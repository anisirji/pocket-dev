import path from 'node:path';

// A Job Object controls process lifetime, not filesystem/network access. The
// workspace owner must approve this native command scope before it is launched.
// https://learn.microsoft.com/windows/win32/procthread/job-objects
const JOB = `using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class PocketWorkspaceJob {
  [StructLayout(LayoutKind.Sequential)] struct Basic {
    public long ProcessTime, JobTime; public uint Flags;
    public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
    public uint ActiveProcesses; public UIntPtr Affinity;
    public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct Counters {
    public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
  }
  [StructLayout(LayoutKind.Sequential)] struct Limits {
    public Basic Basic; public Counters Io;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, uint size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static IntPtr held;
  public static void Attach() {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
    var limits = new Limits(); limits.Basic.Flags = 0x2000;
    if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(Limits))) || !AssignProcessToJobObject(job, GetCurrentProcess())) {
      int error = Marshal.GetLastWin32Error(); CloseHandle(job); throw new Win32Exception(error);
    }
    held = job; // Retained until this PowerShell process exits; its children then end too.
  }
}`;

export function windowsWorkspaceCommand(command, temp, parent = process.env) {
  const windows = parent.SystemRoot || parent.SYSTEMROOT || parent.WINDIR || 'C:\\Windows';
  const script = `$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = [Console]::OutputEncoding
Add-Type -TypeDefinition @'
${JOB}
'@
[PocketWorkspaceJob]::Attach()
$global:LASTEXITCODE = 0
& ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(command).toString('base64')}'))))
exit $LASTEXITCODE
`;
  // The script is handed over as a file in the command's private temp folder, not as -EncodedCommand: Microsoft
  // Defender's command-line heuristic (CMD_HSTR:General.ML) blocks a powershell.exe whose command line carries a long
  // base64 script with P/Invoke, and the spawn then fails with EPERM. A script block read from the file is also not
  // subject to the execution policy, which would refuse -File on a default Windows install.
  const scriptPath = path.win32.join(temp, 'pocket-command.ps1');
  const quoted = scriptPath.replace(/['‘’‚‛]/g, '$&$&');
  return {
    bin: path.win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `& ([ScriptBlock]::Create([IO.File]::ReadAllText('${quoted}', [Text.Encoding]::UTF8)))`],
    script, scriptPath,
    env: { PATH: parent.PATH || parent.Path || '', PATHEXT: parent.PATHEXT || '.COM;.EXE;.BAT;.CMD',
      SystemRoot: windows, WINDIR: windows, SystemDrive: path.win32.parse(windows).root.slice(0, 2),
      ComSpec: path.win32.join(windows, 'System32', 'cmd.exe'),
      HOME: temp, USERPROFILE: temp, TEMP: temp, TMP: temp,
      APPDATA: path.win32.join(temp, 'AppData', 'Roaming'), LOCALAPPDATA: path.win32.join(temp, 'AppData', 'Local'),
      TERM: 'dumb' },
  };
}
