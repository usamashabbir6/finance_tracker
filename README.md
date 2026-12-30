# Finance Tracker

A phone app for daily expenses, income and savings in PKR. It works offline and saves every
amount as you type.

- **No server.** Records are kept in the browser's database (IndexedDB) on your own device.
  Nothing you enter is sent to GitHub or anyone else.
- **Backup.** Settings > Save a backup. Restore the file on another phone to move your records.
- **Plain files.** No build step: GitHub Pages serves this folder as it is.

When you change any file, also raise `VERSION` in `sw.js`, or phones will keep the old copy.
