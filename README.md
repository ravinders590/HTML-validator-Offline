# Vnu HTML Validator for Chrome

Validates the page you are looking at with the [Nu Html Checker](https://github.com/validator/validator) (`vnu.jar`). Pages are checked on your own computer and are not sent anywhere.

Chrome cannot run a `.jar`, so there are two parts:

- `extension/`: the Chrome extension.
- `host/`: a small helper that Chrome starts by itself and that runs `vnu.jar`.
## Download VNU JaR
https://drive.google.com/file/d/1UscTn9GlcjrpIRqKJ47Ngh7ERKrCrsaO/view?usp=sharing

## Install (Windows)

Requires Node.js and Java 17 or newer. Java is looked up in `VNU_JAVA`, `JAVA_HOME`, `PATH`, the runtime of the Red Hat Java extension for VS Code, and common install folders.

1. Double-click `install.bat`. It registers the helper for your Windows user.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Optional, for `file://` pages: open the extension's **Details** and turn on **Allow access to file URLs**.

If you move this folder, run `install.bat` again and load the extension from the new place. Microsoft Edge works the same way (`edge://extensions`).

## Use

Open a page and click the extension's icon. The popup shows the page's URL. Choose what to check and click **Analyze HTML**; the report appears when the check is complete. The first check takes a few seconds. You can close the popup meanwhile: the report is still saved.

- **Page source** checks the HTML as the server sends it, downloaded again with your cookies.
- **Rendered page** checks the page as it is now, after JavaScript. Line numbers refer to that generated HTML.

**Download report** saves the full report as an HTML file you can open or share. The popup then shows where the file was saved. It also works for reports opened from History.

**Multiple pages** opens a tab for checking up to 100 pages at once. Enter one URL per line, or click **Add open tabs**, and click **Analyze all**. Chrome asks once for access to the sites in the list. Each page gets its own entry in History, and **Download combined report** saves all results in one HTML file. Results can be filtered, searched and sorted; open a page to see its messages, with repeated ones grouped. With **Rendered page**, each page is opened briefly in a background tab.

**History** lists the last 300 reports, newest first. Click one to open it again, or delete one or all of them. Reports are stored in your browser profile only. Pages in Incognito windows are not saved.

The checker stops after 1000 messages. Chrome's own pages and the Chrome Web Store cannot be validated.

The checker uses roughly 350 MB of memory. It ends after 10 minutes without use, or when Chrome closes.

## Uninstall

Run `uninstall.bat`, then remove the extension in `chrome://extensions`.

## Development

`node --test test/host.test.js` tests the helper with the real `vnu.jar`. To update the checker, replace `host/vnu.jar`.
