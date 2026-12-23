using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Markup.Xaml;
using Avalonia.Themes.Fluent;

namespace AppLockerEditor.App;

public sealed class App : Application
{
    public override void Initialize()
    {
        Styles.Add(new FluentTheme());
    }

    public override void OnFrameworkInitializationCompleted()
    {
        if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
        {
            desktop.MainWindow = new Window
            {
                Title = "AppLocker Policy Editor",
                Width = 1000,
                Height = 640,
                Content = new TextBlock { Text = "Placeholder: no policy loaded yet.", Margin = new Thickness(24) },
            };
        }

        base.OnFrameworkInitializationCompleted();
    }
}
