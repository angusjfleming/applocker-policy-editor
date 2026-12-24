export interface Command {
  title: string;
  /** What it tells the person, and anything they need to change first. */
  help: string;
  text: string;
}

/**
 * Makes the log that programs and DLLs share 100 MB. Its usual limit is about 1 MB, which DLL events
 * filled within seconds on Windows 11. Kept out of the list below because it changes a setting:
 * https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/wevtutil
 */
export const ENLARGE_LOG_COMMAND = 'wevtutil sl "Microsoft-Windows-AppLocker/EXE and DLL" /ms:104857600';

/** One file with every log, which is what Check event log needs. */
export const EXPORT_EVENTS: Command = {
  title: 'Export the AppLocker events as XML',
  help: 'Saves all four logs in one text file. "No events were found" only means that a log is empty.',
  text: `'<Events>', ('EXE and DLL', 'MSI and Script', 'Packaged app-Execution', 'Packaged app-Deployment' | ForEach-Object { Get-WinEvent -LogName "Microsoft-Windows-AppLocker/$_" } | ForEach-Object { $_.ToXml() }), '</Events>' | ForEach-Object { $_ } | Set-Content -Encoding UTF8 "$HOME\\Downloads\\applocker-events.xml"`,
};

/**
 * PowerShell commands for finding out what AppLocker is doing on a PC. They only read, or save
 * files to Downloads, so nobody can break a PC by trying one. Each is based on Microsoft's
 * documentation for the AppLocker cmdlets, wevtutil and the AppLocker event logs.
 */
export const COMMAND_GROUPS: { title: string; commands: Command[] }[] = [
  {
    title: 'Policy',
    commands: [
      {
        title: 'Save the policy in effect',
        help: "Combines this PC's own policy with Group Policy.",
        text: 'Get-AppLockerPolicy -Effective -Xml | Out-File "$HOME\\Downloads\\applocker-effective.xml"',
      },
      {
        title: 'Check whether a policy allows a program',
        help: 'Change the two paths to your policy file and the program.',
        text: 'Test-AppLockerPolicy -XmlPolicy "$HOME\\Downloads\\applocker-policy.xml" -Path "C:\\Windows\\System32\\notepad.exe" -User Everyone',
      },
      {
        title: "Show a file's publisher, path and hash",
        help: 'A rule can match these details. Change the path to your file.',
        text: 'Get-AppLockerFileInformation -Path "C:\\Windows\\System32\\notepad.exe" | Format-List',
      },
    ],
  },
  {
    title: 'Is AppLocker working?',
    commands: [
      {
        title: 'Check the Application Identity service',
        help: 'AppLocker enforces rules only while this service runs.',
        text: 'Get-Service AppIDSvc | Format-List Status, StartType',
      },
      {
        title: 'Check that Windows applied the policy',
        help: 'Event 8001 means it was applied. Event 8000 means it failed.',
        text: "Get-WinEvent -MaxEvents 5 -FilterHashtable @{ LogName = 'Microsoft-Windows-AppLocker/EXE and DLL'; Id = 8000, 8001 } | Format-List TimeCreated, Id, Message",
      },
    ],
  },
  {
    title: 'Event logs',
    commands: [
      {
        title: 'Export the AppLocker event logs',
        help: 'Saves all four logs as .evtx files, for “Check event log” or Event Viewer. Replaces any earlier export.',
        text: `'EXE and DLL', 'MSI and Script', 'Packaged app-Execution', 'Packaged app-Deployment' | ForEach-Object { wevtutil epl "Microsoft-Windows-AppLocker/$_" "$HOME\\Downloads\\AppLocker $_.evtx" /ow:true }`,
      },
      EXPORT_EVENTS,
      {
        title: 'Count programs that were blocked',
        help: 'Covers programs and DLLs.',
        text: 'Get-AppLockerFileInformation -EventLog -EventType Denied -Statistics',
      },
      {
        title: 'Count programs that Audit only recorded',
        help: 'Enabled mode blocks these programs and DLLs. Check them before you choose Enabled.',
        text: 'Get-AppLockerFileInformation -EventLog -EventType Audited -Statistics',
      },
    ],
  },
];
