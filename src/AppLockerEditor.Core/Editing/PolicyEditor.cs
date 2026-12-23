using System.Xml.Linq;
using AppLockerEditor.Core.Policy;

namespace AppLockerEditor.Core.Editing;

/// <summary>
/// Makes changes to a policy and keeps the undo history. Each change swaps whole XML nodes, so
/// undo puts back the exact original nodes, including anything the app does not understand.
/// </summary>
public sealed class PolicyEditor
{
    private readonly List<Edit> _undo = new();
    private readonly List<Edit> _redo = new();
    private Edit? _savedAt;

    public PolicyEditor(PolicyDocument document)
    {
        Document = document;
    }

    public PolicyDocument Document { get; }

    public event EventHandler? Changed;

    public bool CanUndo => _undo.Count > 0;

    public bool CanRedo => _redo.Count > 0;

    public string? UndoDescription => _undo.LastOrDefault()?.Description;

    public string? RedoDescription => _redo.LastOrDefault()?.Description;

    public bool HasUnsavedChanges => !ReferenceEquals(_undo.LastOrDefault(), _savedAt);

    public void MarkSaved()
    {
        _savedAt = _undo.LastOrDefault();
        Changed?.Invoke(this, EventArgs.Empty);
    }

    public void SetMode(string collectionType, string mode)
    {
        var collection = Document.FindCollection(collectionType);
        if ((collection?.EnforcementMode ?? RuleCollection.NotConfigured) == mode)
        {
            return;
        }

        var description = $"Change {CollectionNames.Display(collectionType)} mode";
        if (collection is null)
        {
            Do(new Edit(description, new Insert(Document.Root, Document.Root.Nodes().Count(), NewCollection(collectionType, mode))));
            return;
        }

        Do(new Edit(description, new SetAttribute(
            collection.Element, "EnforcementMode", (string?)collection.Element.Attribute("EnforcementMode"), mode)));
    }

    /// <summary>Applies changes to a rule. Returns the updated rule, or the same rule if nothing changed.</summary>
    public Rule UpdateRule(Rule rule, RuleChange change)
    {
        var updated = new XElement(rule.Element);
        change.ApplyTo(updated);
        if (XNode.DeepEquals(updated, rule.Element))
        {
            return rule;
        }

        Do(new Edit($"Edit {Label(rule)}", new Replace(rule.Element, updated)));
        return new Rule(updated);
    }

    public void DeleteRule(Rule rule)
    {
        var parent = rule.Element.Parent ?? throw new ArgumentException("The rule is not in this policy.", nameof(rule));
        Do(new Edit($"Delete {Label(rule)}", new Remove(parent, IndexOf(rule.Element), rule.Element)));
    }

    /// <summary>Adds whichever default rules are missing, as one undoable change. Returns how many were added.</summary>
    public int AddMissingDefaultRules(string collectionType)
    {
        var collection = Document.FindCollection(collectionType);
        var rules = DefaultRules.MissingFrom(collectionType, collection).Select(d => d.ToXml()).ToList();
        if (rules.Count == 0)
        {
            return 0;
        }

        var steps = new List<Step>();
        var element = collection?.Element;
        if (element is null)
        {
            element = NewCollection(collectionType, RuleCollection.NotConfigured);
            steps.Add(new Insert(Document.Root, Document.Root.Nodes().Count(), element));
        }

        var start = element.Nodes().Count();
        steps.AddRange(rules.Select((r, i) => new Insert(element, start + i, r)));
        Do(new Edit($"Add default rules to {CollectionNames.Display(collectionType)}", steps.ToArray()));
        return rules.Count;
    }

    public void Undo()
    {
        if (_undo.Count > 0)
        {
            var edit = Pop(_undo);
            edit.Reverse();
            _redo.Add(edit);
            Changed?.Invoke(this, EventArgs.Empty);
        }
    }

    public void Redo()
    {
        if (_redo.Count > 0)
        {
            var edit = Pop(_redo);
            edit.Apply();
            _undo.Add(edit);
            Changed?.Invoke(this, EventArgs.Empty);
        }
    }

    private void Do(Edit edit)
    {
        edit.Apply();
        _undo.Add(edit);
        _redo.Clear();
        Changed?.Invoke(this, EventArgs.Empty);
    }

    private static Edit Pop(List<Edit> edits)
    {
        var last = edits[^1];
        edits.RemoveAt(edits.Count - 1);
        return last;
    }

    private static string Label(Rule rule) => string.IsNullOrWhiteSpace(rule.Name) ? "rule" : $"“{rule.Name}”";

    private static XElement NewCollection(string type, string mode) =>
        new("RuleCollection", new XAttribute("Type", type), new XAttribute("EnforcementMode", mode));

    private static int IndexOf(XNode node) => node.NodesBeforeSelf().Count();

    private static void InsertAt(XElement parent, int index, XNode node)
    {
        var next = parent.Nodes().ElementAtOrDefault(index);
        if (next is null)
        {
            parent.Add(node);
        }
        else
        {
            next.AddBeforeSelf(node);
        }
    }

    private sealed record Edit(string Description, params Step[] Steps)
    {
        public void Apply()
        {
            foreach (var step in Steps)
            {
                step.Apply();
            }
        }

        public void Reverse()
        {
            foreach (var step in Steps.Reverse())
            {
                step.Reverse();
            }
        }
    }

    private abstract record Step
    {
        public abstract void Apply();

        public abstract void Reverse();
    }

    // XLinq copies a node that already has a parent, so every step detaches a node before attaching it elsewhere.
    private sealed record Insert(XElement Parent, int Index, XElement Node) : Step
    {
        public override void Apply() => InsertAt(Parent, Index, Node);

        public override void Reverse() => Node.Remove();
    }

    private sealed record Remove(XElement Parent, int Index, XElement Node) : Step
    {
        public override void Apply() => Node.Remove();

        public override void Reverse() => InsertAt(Parent, Index, Node);
    }

    private sealed record Replace(XElement Before, XElement After) : Step
    {
        public override void Apply() => Before.ReplaceWith(After);

        public override void Reverse() => After.ReplaceWith(Before);
    }

    private sealed record SetAttribute(XElement Element, string Name, string? Before, string After) : Step
    {
        public override void Apply() => Element.SetAttributeValue(Name, After);

        public override void Reverse() => Element.SetAttributeValue(Name, Before);
    }
}
