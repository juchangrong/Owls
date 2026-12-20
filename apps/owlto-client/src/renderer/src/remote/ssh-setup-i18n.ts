/** Copy for Settings → Devices → Add device → Mac over SSH. */
export const sshSetupEn = {
  'remote.add.option.ssh': 'Mac over SSH',
  'remote.add.option.sshHelp':
    'For a Mac you can log in to with an SSH key, such as a Mac mini without a screen: Owlto installs its server there, keeps it running, and pairs with it. Nothing to type on that Mac.',
  'remote.ssh.title': 'Add a Mac over SSH',
  'remote.ssh.intro':
    'Owlto logs in to the other Mac with your SSH key, installs the Owlto server there, keeps it running, and pairs with it. The two Macs need to reach each other on the same network or Tailscale.',
  'remote.ssh.targetLabel': 'SSH destination',
  'remote.ssh.targetPlaceholder': 'me@192.168.1.20 or a Host from ~/.ssh/config',
  'remote.ssh.targetInvalid': 'Use user@host, a host name, or a Host alias, without spaces.',
  'remote.ssh.modeLabel': 'Keep it running',
  'remote.ssh.mode.daemon': 'From startup',
  'remote.ssh.mode.agent': 'While logged in',
  'remote.ssh.mode.daemonHelp':
    'A LaunchDaemon: runs from startup, even when nobody is logged in. Needs that Mac’s administrator password once.',
  'remote.ssh.mode.agentHelp':
    'A LaunchAgent: no password, but it runs only while you are logged in on that Mac’s screen.',
  'remote.ssh.passwordLabel': 'That Mac’s password (for sudo)',
  'remote.ssh.passwordHelp': 'Sent once over SSH to sudo on that Mac. Owlto doesn’t save it.',
  'remote.ssh.packageLabel': 'Server package',
  'remote.ssh.package.bundled': 'Built in · {{list}}',
  'remote.ssh.package.checkout': 'Built in this checkout · {{list}}',
  'remote.ssh.packageNone': 'Choose a package',
  'remote.ssh.packageChoose': 'Choose…',
  'remote.ssh.packageChooseOther': 'Choose another…',
  'remote.ssh.packageReset': 'Use built-in',
  'remote.ssh.packageHelp':
    'Owlto installs the one for that Mac’s chip, and skips the upload when that version is already installed there. Another package must be an owlto-server-<version>-darwin-<arch>.tar.gz.',
  'remote.ssh.packageMismatch':
    'The built-in package is for another Owlto version than this app. Choose a matching one if pairing fails.',
  'remote.ssh.start': 'Install and pair',
  'remote.ssh.requirements':
    'Needs key login to that Mac (run ssh-copy-id with the destination in Terminal) and Remote Login turned on in its System Settings → General → Sharing. Owlto never types an SSH password.',
  'remote.ssh.target': 'Setting up {{target}}',
  'remote.ssh.step.connect': 'Connect over SSH',
  'remote.ssh.step.probe': 'Check the Mac',
  'remote.ssh.step.preflight': 'Check the port and tools',
  'remote.ssh.step.upload': 'Upload the server',
  'remote.ssh.step.install': 'Install',
  'remote.ssh.step.launch': 'Start it under launchd',
  'remote.ssh.step.pair': 'Pair',
  'remote.ssh.step.verify': 'Compare the safety codes',
  'remote.ssh.status.pending': 'Not started',
  'remote.ssh.status.running': 'In progress',
  'remote.ssh.status.done': 'Done',
  'remote.ssh.status.failed': 'Failed',
  'remote.ssh.status.skipped': 'Skipped',
  'remote.ssh.hostKey.title': 'First connection to {{host}}:{{port}}',
  'remote.ssh.hostKey.help':
    'Check that this fingerprint is that Mac’s: on it, run ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub. Trusting it adds the key to ~/.ssh/known_hosts.',
  'remote.ssh.hostKey.trust': 'It matches, trust it',
  'remote.ssh.hostKey.reject': 'Don’t trust',
  'remote.ssh.note.sleep':
    'That Mac sleeps when idle, and can’t be reached then. Run sudo pmset -a sleep 0 on it to keep it awake.',
  'remote.ssh.note.missing_tools':
    'Not found on that Mac: {{tools}}. Install them there before its agents can work.',
  'remote.ssh.note.firewall_block_all':
    'That Mac’s firewall blocks all incoming connections. Allow node in its System Settings → Network → Firewall.',
  'remote.ssh.note.low_disk': 'Only {{freeMb}} MB free on that Mac.',
  'remote.ssh.note.desktop_app':
    'The Owlto app is on that Mac too. The server keeps its own data in ~/.owlto-server, apart from the app’s.',
  'remote.ssh.done': 'Paired with {{name}} · owlto-server {{version}}',
  'remote.ssh.doneHelp':
    'Both Macs show these digits. Owlto compared them over SSH, so nothing is in between.',
  'remote.ssh.finish': 'Done',
  'remote.ssh.canceled':
    'Stopped. Whatever was installed stays on that Mac; run the setup again to finish.',
  'remote.ssh.cancel': 'Stop',
  'remote.ssh.retry': 'Try again',
  'remote.ssh.edit': 'Change settings',
  'remote.ssh.error.ssh_failed': 'ssh failed. The details are below.',
  'remote.ssh.error.key_login':
    'That Mac didn’t accept your SSH key. Run ssh-copy-id with this destination in Terminal, and turn on Remote Login on that Mac (System Settings → General → Sharing).',
  'remote.ssh.error.unreachable':
    'Couldn’t reach that Mac over SSH. Check the address, that it is awake, and that Remote Login is on.',
  'remote.ssh.error.local_network':
    'No route to that Mac. If it is awake and Terminal can reach it, macOS is keeping Owlto off the local network: turn on “{{app}}” in System Settings → Privacy & Security → Local Network, or choose Allow if macOS just asked, then try again. If it isn’t listed, quit and reopen Owlto and try again so macOS can ask.',
  'remote.ssh.error.host_key_changed':
    'That Mac’s host key changed since you last connected, which can mean someone is in between. If you reinstalled that Mac, remove its old key with ssh-keygen -R and try again.',
  'remote.ssh.error.host_key_rejected': 'You didn’t trust the host key, so nothing was installed.',
  'remote.ssh.error.host_key_unavailable':
    'Couldn’t read that Mac’s host key. Connect once with ssh in Terminal, then try again.',
  'remote.ssh.error.not_mac':
    'That machine isn’t a Mac ({{detail}}). For Linux, use the owlto-server Linux release.',
  'remote.ssh.error.unsupported_arch':
    'There is no owlto-server package for that chip ({{detail}}).',
  'remote.ssh.error.no_package':
    'No owlto-server package for that Mac’s chip ({{detail}}). Choose one for it under Server package.',
  'remote.ssh.error.package_arch': 'That package is for another chip ({{detail}}).',
  'remote.ssh.error.checksum':
    'The package was damaged on the way (its SHA-256 differs). Try again.',
  'remote.ssh.error.install_failed': 'Installing on that Mac failed.',
  'remote.ssh.error.port_taken':
    'Port 47320 on that Mac is in use by {{detail}}, usually the Owlto app with remote access on. Turn that off there, then try again.',
  'remote.ssh.error.sudo_failed':
    'sudo on that Mac refused the password, or the LaunchDaemon couldn’t be installed.',
  'remote.ssh.error.agent_session':
    'The LaunchAgent needs you logged in on that Mac’s screen. Log in there, or choose “From startup”.',
  'remote.ssh.error.server_not_ready': 'The server didn’t start on that Mac. Its log is below.',
  'remote.ssh.error.access_failed': 'The server couldn’t listen for devices: {{detail}}',
  'remote.ssh.error.pair_failed':
    'Pairing didn’t work. Both Macs need to be on the same network or Tailscale, and Owlto here needs Local Network access (System Settings → Privacy & Security → Local Network).',
  'remote.ssh.error.safety_mismatch':
    'The safety codes didn’t match, so the pairing was removed. Something may be between the two Macs.'
}

export const sshSetupZh: Record<keyof typeof sshSetupEn, string> = {
  'remote.add.option.ssh': '通过 SSH 添加 Mac',
  'remote.add.option.sshHelp':
    '适用于能用 SSH 密钥登录的 Mac，比如没接显示器的 Mac mini：Owlto 会在那台机器上安装服务端、让它保持运行并完成配对，不用在那台 Mac 上操作。',
  'remote.ssh.title': '通过 SSH 添加 Mac',
  'remote.ssh.intro':
    'Owlto 用你的 SSH 密钥登录另一台 Mac，在上面安装 Owlto 服务端、让它保持运行，再和它配对。两台 Mac 要在同一网络或 Tailscale 里能互相访问。',
  'remote.ssh.targetLabel': 'SSH 目标',
  'remote.ssh.targetPlaceholder': 'me@192.168.1.20 或 ~/.ssh/config 里的 Host',
  'remote.ssh.targetInvalid': '请填 user@host、主机名或 Host 别名，不能有空格。',
  'remote.ssh.modeLabel': '保持运行方式',
  'remote.ssh.mode.daemon': '开机即运行',
  'remote.ssh.mode.agent': '登录后运行',
  'remote.ssh.mode.daemonHelp':
    'LaunchDaemon：开机就运行，没人登录也可以。需要输入一次那台 Mac 的管理员密码。',
  'remote.ssh.mode.agentHelp': 'LaunchAgent：不用密码，但只在你登录了那台 Mac 的桌面时运行。',
  'remote.ssh.passwordLabel': '那台 Mac 的密码（给 sudo 用）',
  'remote.ssh.passwordHelp': '只通过 SSH 交给那台 Mac 的 sudo 用一次，Owlto 不会保存。',
  'remote.ssh.packageLabel': '服务端安装包',
  'remote.ssh.package.bundled': '内置 · {{list}}',
  'remote.ssh.package.checkout': '本仓库里构建的 · {{list}}',
  'remote.ssh.packageNone': '请选择安装包',
  'remote.ssh.packageChoose': '选择…',
  'remote.ssh.packageChooseOther': '选择其他…',
  'remote.ssh.packageReset': '改回内置',
  'remote.ssh.packageHelp':
    'Owlto 会安装与那台 Mac 芯片匹配的包；那台机器上已装了同一版本时会跳过上传。自己选的包须是 owlto-server-<版本>-darwin-<架构>.tar.gz。',
  'remote.ssh.packageMismatch':
    '内置的安装包与这个 App 的 Owlto 版本不一致。如果配对失败，请选一个匹配的版本。',
  'remote.ssh.start': '安装并配对',
  'remote.ssh.requirements':
    '需要能用密钥登录那台 Mac（在终端里对这个目标运行 ssh-copy-id），并在它的 系统设置 → 通用 → 共享 里打开“远程登录”。Owlto 从不输入 SSH 密码。',
  'remote.ssh.target': '正在设置 {{target}}',
  'remote.ssh.step.connect': '通过 SSH 连接',
  'remote.ssh.step.probe': '检查这台 Mac',
  'remote.ssh.step.preflight': '检查端口和工具',
  'remote.ssh.step.upload': '上传服务端',
  'remote.ssh.step.install': '安装',
  'remote.ssh.step.launch': '用 launchd 启动',
  'remote.ssh.step.pair': '配对',
  'remote.ssh.step.verify': '核对安全码',
  'remote.ssh.status.pending': '未开始',
  'remote.ssh.status.running': '进行中',
  'remote.ssh.status.done': '完成',
  'remote.ssh.status.failed': '失败',
  'remote.ssh.status.skipped': '已跳过',
  'remote.ssh.hostKey.title': '第一次连接 {{host}}:{{port}}',
  'remote.ssh.hostKey.help':
    '请确认这是那台 Mac 的指纹：在那台机器上运行 ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub 对比。信任后会写入 ~/.ssh/known_hosts。',
  'remote.ssh.hostKey.trust': '一致，信任',
  'remote.ssh.hostKey.reject': '不信任',
  'remote.ssh.note.sleep':
    '那台 Mac 空闲时会睡眠，睡眠时连不上。在它上面运行 sudo pmset -a sleep 0 可以保持唤醒。',
  'remote.ssh.note.missing_tools': '那台 Mac 上找不到：{{tools}}。装好后它的 agent 才能用。',
  'remote.ssh.note.firewall_block_all':
    '那台 Mac 的防火墙阻止了所有传入连接，请在它的 系统设置 → 网络 → 防火墙 里允许 node。',
  'remote.ssh.note.low_disk': '那台 Mac 只剩 {{freeMb}} MB 可用空间。',
  'remote.ssh.note.desktop_app':
    '那台 Mac 上也装了 Owlto 应用。服务端的数据单独放在 ~/.owlto-server，和应用的数据分开。',
  'remote.ssh.done': '已和 {{name}} 配对 · owlto-server {{version}}',
  'remote.ssh.doneHelp': '两台 Mac 显示的都是这组数字。Owlto 已通过 SSH 核对过，中间没有别人。',
  'remote.ssh.finish': '完成',
  'remote.ssh.canceled': '已停止。已经装上的东西留在那台 Mac 上，再运行一次即可完成。',
  'remote.ssh.cancel': '停止',
  'remote.ssh.retry': '重试',
  'remote.ssh.edit': '修改设置',
  'remote.ssh.error.ssh_failed': 'ssh 执行失败，详情见下方。',
  'remote.ssh.error.key_login':
    '那台 Mac 不接受你的 SSH 密钥。请在终端里对这个目标运行 ssh-copy-id，并在那台 Mac 上打开 远程登录（系统设置 → 通用 → 共享）。',
  'remote.ssh.error.unreachable':
    '无法通过 SSH 连到那台 Mac。请检查地址、它是否处于唤醒状态、远程登录是否打开。',
  'remote.ssh.error.local_network':
    '连不到那台 Mac（No route to host）。如果它开着、终端也能连上，就是 macOS 不允许 Owlto 访问本地网络：请在 系统设置 → 隐私与安全性 → 本地网络 里打开“{{app}}”；如果系统刚弹出询问，请选“允许”。然后点重试。如果列表里没有它，请退出并重新打开 Owlto 后再重试，让系统弹出询问。',
  'remote.ssh.error.host_key_changed':
    '那台 Mac 的主机密钥和上次连接时不同，可能有人在中间。如果你重装过那台 Mac，请用 ssh-keygen -R 删掉旧密钥后重试。',
  'remote.ssh.error.host_key_rejected': '你没有信任这个主机密钥，所以什么都没有安装。',
  'remote.ssh.error.host_key_unavailable':
    '读不到那台 Mac 的主机密钥。请先在终端里用 ssh 连一次，再重试。',
  'remote.ssh.error.not_mac':
    '那台机器不是 Mac（{{detail}}）。Linux 请用 owlto-server 的 Linux 版本。',
  'remote.ssh.error.unsupported_arch': '这种芯片（{{detail}}）没有 owlto-server 安装包。',
  'remote.ssh.error.no_package':
    '没有适合那台 Mac 芯片（{{detail}}）的 owlto-server 安装包。请在「服务端安装包」里选一个。',
  'remote.ssh.error.package_arch': '这个安装包是给另一种芯片的（{{detail}}）。',
  'remote.ssh.error.checksum': '安装包在传输中损坏了（SHA-256 不一致），请重试。',
  'remote.ssh.error.install_failed': '在那台 Mac 上安装失败。',
  'remote.ssh.error.port_taken':
    '那台 Mac 的 47320 端口被 {{detail}} 占用，通常是开着远程访问的 Owlto 应用。请先在那边关掉，再重试。',
  'remote.ssh.error.sudo_failed': '那台 Mac 的 sudo 拒绝了这个密码，或者 LaunchDaemon 装不上。',
  'remote.ssh.error.agent_session':
    'LaunchAgent 需要你登录着那台 Mac 的桌面。请先在那边登录，或者改选“开机即运行”。',
  'remote.ssh.error.server_not_ready': '服务端没能在那台 Mac 上启动，日志见下方。',
  'remote.ssh.error.access_failed': '服务端无法监听设备连接：{{detail}}',
  'remote.ssh.error.pair_failed':
    '配对没有成功。两台 Mac 要在同一网络或 Tailscale 里，而且这台的 Owlto 需要“本地网络”权限（系统设置 → 隐私与安全性 → 本地网络）。',
  'remote.ssh.error.safety_mismatch':
    '两边的安全码不一致，已经删掉这次配对。两台 Mac 之间可能有人。'
}
