# Uninstall OpenSkydive completely

Deleting the app (or running Windows uninstall) keeps your settings and state, so a reinstall picks them up.
App cleaner tools match files by bundle id and miss the hidden folders in your home directory. These steps
remove the rest. Removing local files does not delete your account: for that, use **Settings > Account >
Delete data or account** before you uninstall (see [account.md](account.md)).

## macOS

1. Quit OpenSkydive from its menu bar icon. This also stops its service and native helper.
2. Reset the privacy grants while the app is still installed:

   ```sh
   for id in fun.brezza.openskydive.app fun.brezza.openskydive.native; do
     tccutil reset Accessibility "$id"; tccutil reset ScreenCapture "$id"; tccutil reset Microphone "$id"; tccutil reset SpeechRecognition "$id"
   done
   ```

   An error for an id or permission that was never granted is harmless.
3. Drag `/Applications/OpenSkydive.app` to the Trash. If OpenSkydive is still listed under **System Settings >
   General > Login Items**, remove it there.
4. Delete the data. This also deletes your settings, playbooks, saved keys, logs and point-shot screenshots:

   ```sh
   rm -rf ~/.local/state/openskydive ~/.config/openskydive \
     ~/Library/Application\ Support/OpenSkydive ~/Library/Logs/OpenSkydive \
     ~/Library/Caches/fun.brezza.openskydive.app ~/Library/WebKit/fun.brezza.openskydive.app \
     ~/Library/HTTPStorages/fun.brezza.openskydive.app
   defaults delete fun.brezza.openskydive.app
   ```

   `~/Pictures/OpenSkydive` holds icons made for your files. Delete it only if you no longer want them.
5. Delete saved keys from the Keychain. Each command removes one item, so repeat it until it reports that the
   item could not be found:

   ```sh
   security delete-generic-password -s "OpenSkydive model API key"
   security delete-generic-password -s "volcengine-speech-access-token"   # Doubao voice; skip if another tool uses it
   ```

## Windows

1. Uninstall **OpenSkydive** in **Settings > Apps > Installed apps**. This removes the program, the Start menu
   entry, the `openskydive://` link handler and the start-at-login value.
2. Delete the data (PowerShell):

   ```powershell
   Remove-Item -Recurse -Force "$env:APPDATA\OpenSkydive", "$env:LOCALAPPDATA\OpenSkydive"
   ```

3. In **Credential Manager > Web Credentials**, remove the entries named `OpenSkydive model API key` and
   `OpenSkydive Doubao ASR`.

### An update that stopped halfway

During an update, Setup first moves the installed app to
`%LOCALAPPDATA%\Programs\OpenSkydive.previous`. Then it installs the new version and deletes that copy. If the update
fails or is cancelled, Setup moves the copy back by itself.

If the update stops because Setup is ended or the PC loses power, OpenSkydive may not open, and the `.previous` folder
stays. To recover:

- **Run the installer again.** Any OpenSkydive Setup will do. It moves the copy back first, then installs.
- **Or restore the old version by hand:**

  1. Quit OpenSkydive.
  2. Run this in PowerShell:

     ```powershell
     $p = "$env:LOCALAPPDATA\Programs\OpenSkydive"
     if (Test-Path "$p.previous") { Remove-Item -Recurse -Force $p -ErrorAction SilentlyContinue; Rename-Item "$p.previous" OpenSkydive }
     ```

Uninstalling also removes a leftover `.previous` folder.

## Connected agents

Agents you connected by hand still list the server. Remove the `openskydive` MCP entry from each one (the file
or command is in [clients/](clients/)). If you used `openskydive antigravity`, also remove
`openskydive-decider` from `~/.gemini/config/mcp_config.json`. If you installed the CLI from source, run
`npm unlink -g openskydive` and delete the checkout.
