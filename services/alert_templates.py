"""Ready-made alert rules.

Each entry is a normal alert rule plus a key, a category and (where well established) MITRE ATT&CK
technique IDs for reference. Values in ``contains_any`` / ``one_of`` are separated by ``;``.
These are starting points: legitimate software can trigger some of them, so review the alerts.
"""
from services import sysmon_schema as schema

CATEGORIES = ["Windows", "Execution", "Persistence", "Defense evasion", "Credential access", "Discovery",
              "Network and lateral movement", "Files", "Sysmon health"]


def _c(field, operator, value):
    return {"field": field, "operator": operator, "value": value}


def _t(key, category, name, severity, description, event_ids, conditions, match="all", mitre=(), repeat_minutes=None):
    return {"key": key, "category": category, "name": name, "severity": severity, "description": description,
            "match": match, "event_ids": list(event_ids), "conditions": conditions, "mitre": list(mitre),
            "repeat_minutes": repeat_minutes}


DEFENDER = "Microsoft-Windows-Windows Defender/Operational"


def _w(key, name, severity, description, logs, event_ids, requires, threshold=None):
    return {"key": key, "category": "Windows", "name": name, "severity": severity, "description": description,
            "match": "all", "event_ids": event_ids, "conditions": [], "mitre": [], "source": "windows",
            "logs": logs, "threshold": threshold, "requires": requires}


_WINDOWS = [
    _w("win-failed-logons", "Many failed logons", "high", "5 or more failed logons within 5 minutes.",
       ["Security"], [4625], "Security log (run as administrator)", {"count": 5, "minutes": 5}),
    _w("win-log-cleared", "Event log cleared", "critical", "The Security or System log was cleared.",
       ["Security", "System"], [1102, 104], "Security and System logs (run as administrator)"),
    _w("win-new-user", "New user account", "medium", "A user account was created.",
       ["Security"], [4720], "Security log (run as administrator)"),
    _w("win-new-service", "New service installed", "medium", "A service was added. Installers do this too.",
       ["System", "Security"], [7045, 4697], "System log; Security log for more detail"),
    _w("win-defender", "Defender detection", "critical", "Microsoft Defender found a threat.",
       [DEFENDER], [1006, 1015, 1116], "Defender log"),
]

# Normal Windows programs left out of noisy rules. Full paths, not names alone: a program that only
# calls itself msmpeng.exe or svchost.exe somewhere else still raises the alert.
def _system(*names):
    return ";".join(f"\\windows\\system32\\{name}.exe" for name in names)


_DEFENDER_EXE = "\\program files\\windows defender\\msmpeng.exe"
_DEFENDER_DIR = "\\programdata\\microsoft\\windows defender\\platform\\"     # only Windows can write here


def _not_defender(field):
    return [_c(field, "not_ends_with", _DEFENDER_EXE), _c(field, "not_contains", _DEFENDER_DIR)]


_RAW = [
    # ---- Execution
    _t("encoded-powershell", "Execution", "PowerShell with an encoded command", "high",
       "PowerShell started with -enc / -EncodedCommand, often used to hide what a script does.", [1],
       [_c("Image", "ends_with", "powershell.exe"), _c("CommandLine", "contains_any", '" -enc ";" -encodedcommand "')],
       mitre=["T1059.001"]),
    _t("powershell-download", "Execution", "PowerShell downloading from the internet", "high",
       "PowerShell used a download method such as DownloadString, Invoke-WebRequest or WebClient.", [1],
       [_c("Image", "ends_with", "powershell.exe"),
        _c("CommandLine", "contains_any", 'downloadstring;downloadfile;invoke-webrequest;"iwr ";net.webclient;start-bitstransfer')],
       mitre=["T1059.001", "T1105"]),
    _t("powershell-hidden-bypass", "Execution", "PowerShell hidden window or policy bypass", "medium",
       "PowerShell started with a hidden window or with the execution policy bypassed.", [1],
       [_c("Image", "ends_with", "powershell.exe"),
        _c("CommandLine", "contains_any", '"-w hidden";"-windowstyle hidden";"-ep bypass";"-executionpolicy bypass"')],
       mitre=["T1059.001"]),
    _t("script-host", "Execution", "Script host started", "low",
       "wscript, cscript or mshta ran. Normal for some software, worth a look otherwise.", [1],
       [_c("Image", "ends_with", "\\wscript.exe"), _c("Image", "ends_with", "\\cscript.exe"), _c("Image", "ends_with", "\\mshta.exe")],
       match="any", mitre=["T1059.005"]),
    _t("office-spawns-shell", "Execution", "Office program started a command shell", "high",
       "Word, Excel, PowerPoint or Outlook launching cmd or PowerShell is a classic malware sign.", [1],
       [_c("ParentImage", "contains_any", "winword.exe;excel.exe;powerpnt.exe;outlook.exe"),
        _c("Image", "contains_any", "cmd.exe;powershell.exe;wscript.exe;cscript.exe")], mitre=["T1204.002"]),
    _t("program-from-temp", "Execution", "Program started from a Temp or Downloads folder", "low",
       "Legitimate software rarely runs directly from a Temp or Downloads folder.", [1],
       [_c("Image", "contains", "\\AppData\\Local\\Temp\\"), _c("Image", "contains", "\\Windows\\Temp\\"),
        _c("Image", "contains", "\\Downloads\\")], match="any", mitre=["T1204"], repeat_minutes=60),
    _t("mshta-remote", "Execution", "mshta running a remote or script address", "high",
       "mshta.exe was given a web address or script, a known way to run code through a trusted Windows program.", [1],
       [_c("Image", "ends_with", "\\mshta.exe"), _c("CommandLine", "contains_any", "http://;https://;javascript:;vbscript:")],
       mitre=["T1218.005"]),
    _t("rundll32-script", "Execution", "rundll32 running a script", "high",
       "rundll32.exe was used to run JavaScript or HTML application code.", [1],
       [_c("Image", "ends_with", "\\rundll32.exe"), _c("CommandLine", "contains_any", "javascript:;mshtml,runhtmlapplication")],
       mitre=["T1218.011"]),
    _t("regsvr32-remote", "Execution", "regsvr32 loading a remote script", "high",
       "regsvr32.exe with scrobj.dll or a web address (“Squiblydoo”) runs remote code.", [1],
       [_c("Image", "ends_with", "\\regsvr32.exe"), _c("CommandLine", "contains_any", "scrobj.dll;/i:http;/i:https")],
       mitre=["T1218.010"]),
    _t("certutil-abuse", "Execution", "certutil downloading or decoding files", "high",
       "certutil.exe used to download (urlcache) or decode a file. It is a certificate tool, not a downloader.", [1],
       [_c("Image", "ends_with", "\\certutil.exe"), _c("CommandLine", "contains_any", "-urlcache;/urlcache;-decode;/decode")],
       mitre=["T1105", "T1140"]),
    _t("bitsadmin-transfer", "Execution", "bitsadmin file transfer", "medium",
       "bitsadmin.exe used to download or upload a file in the background.", [1],
       [_c("Image", "ends_with", "\\bitsadmin.exe"), _c("CommandLine", "contains_any", "/transfer;/addfile")], mitre=["T1197"]),
    _t("wmic-remote-exec", "Execution", "wmic starting a process or reaching another computer", "high",
       "wmic.exe used “process call create” or /node: to run something locally or on another computer.", [1],
       [_c("Image", "ends_with", "\\wmic.exe"), _c("CommandLine", "contains_any", "process call create;/node:")], mitre=["T1047"]),
    _t("wmi-spawns-shell", "Execution", "WMI started a command shell", "high",
       "A command shell was started by the WMI provider host, typical of remote WMI execution.", [1],
       [_c("ParentImage", "ends_with", "\\wmiprvse.exe"), _c("Image", "contains_any", "cmd.exe;powershell.exe")], mitre=["T1047"]),
    # ---- Persistence
    _t("startup-folder-file", "Persistence", "New file in a Startup folder", "medium",
       "Files placed in a Startup folder run every time you sign in.", [11],
       [_c("TargetFilename", "contains", "\\Start Menu\\Programs\\Startup\\")], mitre=["T1547.001"]),
    _t("autorun-registry", "Persistence", "Autorun registry key changed", "medium",
       "A program registered itself to start automatically through the Run registry keys.", [12, 13, 14],
       # the backslash after Run leaves out RunNotification; values under Run and RunOnce still match
       [_c("TargetObject", "contains_any", "\\currentversion\\run\\;\\currentversion\\runonce\\"),
        _c("Image", "not_ends_with", _system("sihost"))], mitre=["T1547.001"]),
    _t("schtasks-create", "Persistence", "Scheduled task created from the command line", "medium",
       "schtasks.exe /create makes a task that can run code later or at every sign-in.", [1],
       [_c("Image", "ends_with", "\\schtasks.exe"), _c("CommandLine", "contains", "/create"),
        _c("ParentImage", "not_ends_with", "\\common files\\microsoft shared\\clicktorun\\officeclicktorun.exe")], mitre=["T1053.005"]),
    _t("service-created", "Persistence", "Windows service created from the command line", "medium",
       "sc.exe create / binPath adds a new service.", [1],
       [_c("Image", "ends_with", "\\sc.exe"), _c("CommandLine", "contains", "create"), _c("CommandLine", "contains", "binpath")],
       mitre=["T1543.003"]),
    _t("startup-hijack-registry", "Persistence", "Winlogon, AppInit or IFEO registry key changed", "high",
       "Registry places that Windows uses to start programs at sign-in or to redirect a program were changed.", [12, 13, 14],
       [_c("TargetObject", "contains_any", "image file execution options;\\winlogon\\shell;\\winlogon\\userinit;appinit_dlls"),
        *_not_defender("Image")],
       mitre=["T1546.012", "T1547.004"]),
    _t("wmi-subscription", "Persistence", "WMI event subscription created", "high",
       "A WMI filter, consumer or binding was created. This is a known hidden way to stay on a computer.", [19, 20, 21],
       [_c("id", "one_of", "19;20;21")], mitre=["T1546.003"]),
    _t("new-local-account", "Persistence", "Local user or administrator added from the command line", "high",
       "net.exe was used to add a user or to add someone to the Administrators group.", [1],
       [_c("Image", "contains_any", "\\net.exe;\\net1.exe"), _c("CommandLine", "contains", "/add"),
        _c("CommandLine", "contains_any", '" user ";"localgroup administrators"')],
       mitre=["T1136.001", "T1098"]),
    # ---- Defense evasion
    _t("clear-event-logs", "Defense evasion", "Windows event logs cleared", "high",
       "Someone cleared a Windows event log, which removes evidence.", [1],
       [_c("CommandLine", "contains_any", "wevtutil cl;wevtutil.exe cl;clear-eventlog;wevtutil clear-log")], mitre=["T1070.001"]),
    _t("disable-defender", "Defense evasion", "Windows Defender turned off or excluded", "high",
       "Defender settings were changed to turn off protection or to exclude a folder.", [1],
       [_c("CommandLine", "contains_any", "disablerealtimemonitoring;add-mppreference;set-mppreference;stop windefend")],
       mitre=["T1562.001"]),
    _t("firewall-changed", "Defense evasion", "Firewall changed with netsh", "medium",
       "netsh was used to change Windows Firewall rules or to forward ports.", [1],
       [_c("Image", "ends_with", "\\netsh.exe"), _c("CommandLine", "contains_any", "advfirewall set;firewall add rule;portproxy")],
       mitre=["T1562.004"]),
    _t("shadow-copy-delete", "Defense evasion", "Backups or shadow copies deleted", "critical",
       "Deleting shadow copies or disabling recovery is a typical first step of ransomware.", [1],
       [_c("CommandLine", "contains_any", "vssadmin delete shadows;vssadmin.exe delete shadows;wmic shadowcopy delete;wbadmin delete;recoveryenabled no;resize shadowstorage")],
       mitre=["T1490"]),
    _t("process-tampering", "Defense evasion", "Process tampering detected", "critical",
       "Sysmon detected a program whose memory was changed to hide malicious code.", [25],
       [_c("id", "equals", "25"), _c("Image", "not_ends_with",
        "\\program files\\git\\usr\\bin\\bash.exe;\\program files\\git\\bin\\bash.exe")], mitre=["T1055.012"]),
    _t("remote-thread", "Defense evasion", "Thread started inside another program", "medium",
       "One program started a thread in another. Used by injection; some security software does it legitimately.", [8],
       [_c("id", "equals", "8"), _c("SourceImage", "not_ends_with", _system("csrss", "wininit", "winlogon", "services", "dwm")),
        *_not_defender("SourceImage")], mitre=["T1055"]),
    _t("unsigned-driver", "Defense evasion", "Unsigned driver loaded", "high",
       "A kernel driver without a valid signature was loaded.", [6], [_c("Signed", "equals", "false")]),
    _t("masquerade-svchost", "Defense evasion", "svchost.exe started by something other than services.exe", "medium",
       "Real svchost.exe is started by services.exe. Malware often imitates the name.", [1],
       [_c("Image", "ends_with", "\\svchost.exe"), _c("ParentImage", "not_contains", "\\services.exe")], mitre=["T1036.005"]),
    # ---- Credential access
    _t("lsass-access", "Credential access", "Program accessed lsass.exe", "critical",
       "lsass.exe holds password material. Access by unexpected programs can mean credential theft.", [10],
       [_c("TargetImage", "ends_with", "\\lsass.exe"),
        _c("SourceImage", "not_ends_with", _system("svchost", "taskmgr", "csrss", "wininit", "services", "lsass")
           + ";\\program files (x86)\\microsoft\\edgeupdate\\microsoftedgeupdate.exe"),
        *_not_defender("SourceImage"),
        _c("GrantedAccess", "not_one_of", "0x1000;0x1400")], mitre=["T1003.001"]),
    _t("lsass-dump-comsvcs", "Credential access", "lsass dumped with comsvcs.dll", "critical",
       "rundll32 with comsvcs.dll MiniDump is a well-known way to copy password material out of lsass.", [1],
       [_c("CommandLine", "contains", "comsvcs"), _c("CommandLine", "contains", "minidump")], mitre=["T1003.001"]),
    _t("registry-hive-save", "Credential access", "Registry hives saved (SAM, SECURITY, SYSTEM)", "high",
       "reg.exe save of the SAM, SECURITY or SYSTEM hive can be used to extract password hashes.", [1],
       [_c("Image", "ends_with", "\\reg.exe"), _c("CommandLine", "contains", "save"),
        _c("CommandLine", "contains_any", "hklm\\sam;hklm\\security;hklm\\system")], mitre=["T1003.002"]),
    _t("credential-tools", "Credential access", "Known credential or attack tool started", "high",
       "A well-known tool (mimikatz, procdump, LaZagne, Rubeus, SharpHound) ran, even if renamed.", [1],
       [_c("Image", "contains_any", "\\mimikatz;\\procdump;\\lazagne;\\rubeus;\\sharphound"),
        _c("OriginalFileName", "contains_any", "mimikatz;procdump;lazagne;rubeus;sharphound")], match="any", mitre=["T1003"]),
    _t("wdigest-registry", "Credential access", "WDigest credential caching switched on", "high",
       "UseLogonCredential makes Windows keep clear-text passwords in memory.", [12, 13, 14],
       [_c("TargetObject", "contains", "wdigest\\uselogoncredential")], mitre=["T1003"]),
    # ---- Discovery
    _t("recon-commands", "Discovery", "Reconnaissance commands", "low",
       "Commands that map out the user, domain or administrators. Common right after a break-in, also used by admins.", [1],
       [_c("CommandLine", "contains_any", 'whoami /all;whoami /priv;nltest /dclist;nltest /domain_trusts;net group "domain admins"')],
       mitre=["T1033", "T1087"]),
    # ---- Network and lateral movement
    _t("suspicious-port", "Network and lateral movement", "Connection to port 4444", "medium",
       "Port 4444 is a well-known default for remote-access tools.", [3], [_c("DestinationPort", "equals", "4444")]),
    _t("rdp-outbound", "Network and lateral movement", "Outgoing Remote Desktop connection", "medium",
       "This computer connected to port 3389 on another computer.", [3],
       [_c("DestinationPort", "equals", "3389"), _c("Initiated", "equals", "true")], mitre=["T1021.001"]),
    _t("winrm-outbound", "Network and lateral movement", "Outgoing WinRM connection", "medium",
       "This computer connected to the Windows remote management ports (5985/5986).", [3],
       [_c("DestinationPort", "one_of", "5985;5986"), _c("Initiated", "equals", "true")], mitre=["T1021.006"]),
    _t("smb-outbound", "Network and lateral movement", "Outgoing file-sharing (SMB) connection", "low",
       "A program connected to port 445. Normal for file servers, worth noticing from unexpected programs.", [3],
       [_c("DestinationPort", "equals", "445"), _c("Initiated", "equals", "true")], mitre=["T1021.002"]),
    _t("tor-ports", "Network and lateral movement", "Connection to common Tor ports", "medium",
       "Ports 9001, 9030, 9050 and 9150 are used by the Tor anonymity network.", [3],
       [_c("DestinationPort", "one_of", "9001;9030;9050;9150")], mitre=["T1090.003"]),
    _t("psexec-pipe", "Network and lateral movement", "PsExec-style named pipe", "high",
       "A named pipe used by PsExec and similar remote execution tools was created or used.", [17, 18],
       [_c("PipeName", "contains_any", "psexesvc;paexec;remcom")], mitre=["T1569.002"]),
    _t("c2-pipe-names", "Network and lateral movement", "Named pipe typical of attack frameworks", "medium",
       "Pipe names such as msagent_ and postex_ are default names of well-known attack frameworks.", [17, 18],
       [_c("PipeName", "contains_any", "msagent_;msse-;postex_")]),
    _t("bad-domains", "Network and lateral movement", "Lookup of tunnelling, paste or anonymous-share domains", "medium",
       "The name lookup belongs to a service often used to tunnel traffic or to host and exchange payloads.", [22],
       [_c("QueryName", "contains_any", "ngrok;trycloudflare.com;duckdns.org;no-ip;pastebin.com;transfer.sh;anonfiles;.onion")],
       mitre=["T1102"]),
    _t("remote-access-software", "Network and lateral movement", "Remote-access or file-sync tool started", "low",
       "AnyDesk, TeamViewer, RustDesk, ngrok, rclone or MEGAsync started. Fine if you installed it.", [1],
       [_c("Image", "contains_any", "\\anydesk;\\teamviewer;\\rustdesk;\\ngrok;\\rclone;\\megasync")], mitre=["T1219"]),
    # ---- Files
    _t("exe-in-public-folder", "Files", "Executable written to a shared or temporary folder", "medium",
       "An .exe was created in Public, ProgramData or Windows\\Temp, places where malware likes to hide.", [11],
       [_c("TargetFilename", "contains_any", "\\users\\public\\;\\programdata\\;\\windows\\temp\\"), _c("TargetFilename", "ends_with", ".exe")],
       mitre=["T1036"]),
    _t("double-extension", "Files", "File with a double extension (looks like a document)", "high",
       "Names such as invoice.pdf.exe try to look harmless.", [11],
       [_c("TargetFilename", "contains_any", ".pdf.exe;.doc.exe;.docx.exe;.xls.exe;.xlsx.exe;.jpg.exe;.txt.exe;.pdf.scr")],
       mitre=["T1036.007"]),
    _t("disk-image-download", "Files", "Disk image saved in Downloads", "low",
       "ISO, IMG and VHD files can be used to deliver programs that skip some Windows warnings.", [11],
       [_c("TargetFilename", "contains_any", ".iso;.img;.vhd"), _c("TargetFilename", "contains", "\\downloads\\")]),
    # ---- Sysmon health
    _t("sysmon-config-changed", "Sysmon health", "Sysmon configuration changed", "high",
       "Sysmon's configuration was updated. Expected if you did it; suspicious otherwise.", [16],
       [_c("id", "equals", "16")], mitre=["T1562.001"]),
    _t("sysmon-stopped", "Sysmon health", "Sysmon service stopped", "critical",
       "The Sysmon service changed state to Stopped. Monitoring has a gap.", [4],
       [_c("State", "equals", "Stopped")], mitre=["T1562.001"]),
    _t("sysmon-error", "Sysmon health", "Sysmon reported an error", "medium",
       "Sysmon logged an error event. Some events may not have been recorded.", [255],
       [_c("id", "equals", "255")]),
]


def _requires(event_ids):
    if not event_ids:
        return "Any event"
    names = []
    for number in event_ids:
        label = schema.event_name(number)
        names.append(f"{label} ({number})")
    return ", ".join(names)


TEMPLATES = _WINDOWS + [dict(t, requires=_requires(t["event_ids"])) for t in _RAW]
