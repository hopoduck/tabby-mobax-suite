# tabby-mobax-suite

English | [한국어](./README.ko.md)

A [Tabby](https://tabby.sh) plugin that adds a **MobaXterm-style session sidebar** on the left and a **server status bar** along the bottom.

The point is to stop hunting for a session every time you connect, stop opening a separate SFTP client just to move one file, and stop retyping the same commands.

## Features

### Session list

Keep your saved SSH profiles and folders on the left and connect with a single click.

- A **green dot** marks a connected session; a blinking dot means it is still connecting
- Once you have connected to a host, its **distro logo** (Ubuntu, Debian, Rocky…) takes the place of the profile icon
- Give folders their own icons, and give profiles or folders a color to tell them apart in the list
- **Connect as a different account** without editing the profile — used account names are remembered and are one click away next time
- **Export and import** the profile and folder list as JSON (handy for sharing a session list with your team)

### SFTP file browser

Work with the connected session's files right in the sidebar.

- `cd` in the terminal and **the file list follows along** (pin it to stay put)
- Select several at once (Ctrl/Shift+click, or drag a box), drag onto a folder to move, or `Ctrl+X` / `Ctrl+V`
- `F2` to rename, `Delete` to delete, full keyboard navigation
- Drag a file out of the window (to the desktop, say) to download it; drop OS files in to upload
- Double-click a file to open it in a local editor — **every save goes straight back to the server**, with file permissions preserved

### Macros

Save the commands and keystrokes you type all the time and fire them off at once.

- `Ctrl-Space` opens a palette anywhere to search and run
- Scope each macro globally, to one profile, or to one quick-connect device
- Define `${name}` variables and drop them into commands
- Duplicate an existing macro; export and import as JSON

### Server status bar

Shows the connected server's **CPU, memory, disk, uptime and logged-in users** live along the bottom, with a graph of recent CPU history.

### tmux button

Switches the active SSH tab into tmux control mode. Only appears when the `tabby-tmux` plugin is installed.

### Log highlight

Colors log output in every terminal tab **with your terminal theme's colors** — also inside vim and less — and never recolors text a program already colored.

- Log levels (ERROR red, WARN yellow, DEBUG dimmed), with the JBoss `[stdout]` prefix dimmed. An ERROR or WARN line also gets a faint red / yellow background across its full width — decided by the line's first level word, so `INFO ... ERROR=0` stays plain
- A long line that less or vim folds onto several rows is still read as one line, so SQL and the line background carry across every row
- Leading timestamps and logger packages dimmed, class names highlighted
- MyBatis `==>`/`<==` markers plus SQL keywords, strings and comments
- `key=null` and empty values in object dumps faded, so filled fields stand out
- Exception names, `Caused by:`, stack frames, URLs, request paths, IPs, and durations like `18ms` (red from one second)

## Install

Once the plugin is listed in Tabby's plugin manager you can install it from Settings → Plugins. Until then, copy the folder in by hand.

1. Copy the `tabby-mobax-suite` folder into `%APPDATA%\tabby\plugins\node_modules\`
2. Quit Tabby and start it again

## Usage

Click an icon in the left rail to switch tabs. Clicking the icon that is already open collapses the pane; click again to reopen it. Width and collapsed state are remembered.

### Sessions

- Click a profile to connect.
- Right-click a folder → **아이콘 변경...** — pick a Font Awesome preset or an image file (png/jpg/gif/webp/svg) as the folder's icon. Images are stored with your settings, so they survive deleting the original file, and you can restore the default icon at any time.
- Right-click a profile → **다른 사용자로 접속...** — connect as a different username while leaving the saved profile untouched. Names you have used stay in that menu, so next time it is a single click.
- Toolbar `⋮` → **내보내기 / 불러오기** — move the whole profile and folder list around as a JSON file. Right-click a row or folder to export just that selection. On import you choose between replacing everything, merging and overwriting, or merging and skipping.

### SFTP

- The list follows the terminal's current directory. Turn off the **터미널 폴더 따라가기** toggle at the bottom to stay where you are.
- Move files by dragging them onto a folder or with `Ctrl+X` → `Ctrl+V`. **There is no copy** — SFTP has no copy command, so every move is a rename.
- Double-clicking a text file opens it in the configured editor (Notepad by default). Every save in that editor uploads back to the server.
- Known binaries such as images and archives open with the OS default program instead. Right-click → **연결 프로그램으로 열기** forces that for any file.
- Dragging out of the window exports **one file at a time**. For folders or multiple files, use right-click → download.

### Macros

- Create, edit and reorder macros in the Macros tab. Right-click → **복제** copies an existing one.
- `Ctrl-Space` brings up the palette; search by name and run.
- Scope a macro to a profile or a quick-connect device and it only shows up in those sessions. **모든 매크로** shows every macro regardless, and the tab and the palette share that setting.
- Switch to **변수** mode in the toolbar to define names and values, then use them as `${name}` in command steps.

### Settings

Settings → **MobaX Suite**:

- Which items appear in the rail (Sessions / SFTP / Macros / tmux, plus a Tabby refresh button that is off by default)
- Status bar on/off and how often it refreshes
- Which editor the SFTP list opens files with (Notepad / Notepad++ / VS Code presets, or your own path)
- Vault auto-unlock
- Terminal log highlight on/off, per highlight category
- The installed plugin version is shown at the top

## Good to know

- **Tested on Tabby `1.0.234` and `1.0.235`.** If the sidebar looks off after a big Tabby update, check for a plugin update.
- **Following the terminal's directory** works best when the shell reports where it is. For zsh, add this to `.zshrc`. Without it the plugin still tries to work it out on Linux servers.

  ```sh
  precmd () { echo -n "\x1b]1337;CurrentDir=$(pwd)\x07" }
  ```

  If you have several tabs open on one server and the profile's **Reuse session** option is on, there is no way to tell which tab's directory is which, so the list stays put. Turn that option off and each tab works on its own.

- **The status bar and the distro logos assume a Linux-family server.**
- On servers where the terminal's paths and the SFTP paths differ (Synology and other jailed setups), the plugin works out the mapping and follows along anyway.

## Security notes

- **Vault auto-unlock is optional, and turning it on weakens your protection.** It stores your vault master passphrase encrypted in the OS keystore (Windows DPAPI and the like) and unlocks the vault for you at startup. In exchange, anyone who can touch your unlocked PC can read your stored SSH secrets without being asked for a passphrase. **Don't turn it on for a shared machine.** Clearing the stored passphrase turns it off.
- **Exported profile files contain passwords.** So that they work on the receiving end, stored SSH passwords are written into the file **in plaintext**. Treat an exported file exactly like a password. Private keys are recorded as file paths only, so the receiving machine needs its own copy of the key.
- **Macro variables are stored in plaintext too.** Don't put passwords in them.
- **Dragging a file out of the window** briefly starts a local-only (`127.0.0.1`) server. It is unreachable from outside, and each file gets a single-use address that expires after 60 seconds.

## Build from source

```bash
pnpm install
pnpm build      # produces dist/index.js
pnpm test
pnpm lint
```

While developing it is easier to link the repo into Tabby's plugin folder.

```powershell
New-Item -ItemType Junction -Path "$env:APPDATA\tabby\plugins\node_modules\tabby-mobax-suite" -Target "<path-to-this-repo>"
```

## License

[MIT](./LICENSE)
