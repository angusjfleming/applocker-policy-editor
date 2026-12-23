export const USER = 'S-1-5-21-1-2-3-1001';

export interface EventFields {
  id?: number;
  type?: string;
  path?: string;
  fullPath?: string;
  package?: string;
  hash?: string;
  /** publisher\product\file name\version, or "-" for an unsigned file. */
  signature?: string;
  user?: string;
  time?: string;
}

export const LOGS: Record<string, string> = {
  EXE: 'EXE and DLL',
  DLL: 'EXE and DLL',
  MSI: 'MSI and Script',
  SCRIPT: 'MSI and Script',
  APPX: 'Packaged app-Execution',
};

/** An event in the form Windows 11 writes it, as recorded on a real PC. The contents are made up. */
export function event(fields: EventFields = {}): string {
  const { id = 8002, type = 'EXE', user = USER, signature = '-', time = '2026-12-23T16:21:15.2079394Z' } = fields;
  const item = (name: string, value: string | undefined) => (value === undefined ? '' : `<${name}>${value}</${name}>`);
  return (
    '<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event"><System>' +
    `<Provider Name="Microsoft-Windows-AppLocker" /><EventID>${id}</EventID><TimeCreated SystemTime="${time}" />` +
    `<Channel>Microsoft-Windows-AppLocker/${LOGS[type]}</Channel><Security UserID="${user}" /></System><UserData>` +
    '<RuleAndFileData xmlns="http://schemas.microsoft.com/schemas/event/Microsoft.Windows/1.0.0.0">' +
    item('PolicyName', type) +
    item('TargetUser', user) +
    item('FilePath', fields.path) +
    item('Package', fields.package) +
    item('FileHash', fields.hash) +
    item('Fqbn', signature) +
    item('FullFilePath', fields.fullPath) +
    '</RuleAndFileData></UserData></Event>'
  );
}

/** An App Control event, which AppLocker writes to the same logs. */
export const OTHER_EVENT =
  '<Event xmlns="http://schemas.microsoft.com/win/2004/08/events/event"><System><EventID>8037</EventID>' +
  '<Channel>Microsoft-Windows-AppLocker/MSI and Script</Channel></System><EventData /></Event>';

export const eventLog = (...events: string[]) => `<Events>\r\n${events.join('\r\n')}\r\n</Events>`;
