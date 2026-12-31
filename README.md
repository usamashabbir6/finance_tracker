# Finance Tracker

A phone app for daily expenses, income and savings in PKR. It works offline and saves every
amount as you type.

- **Saved on the phone first**, in the browser's database (IndexedDB), so it works without internet.
- **Cloud saving (optional).** After signing in, records are copied to Cloud Firestore in the owner's
  Firebase project. Each account can reach only its own records (`firestore.rules`). Nothing you
  enter is sent to GitHub.
- **Backup.** Settings > Save a backup. Restore the file on another phone to move your records.
- **Plain files.** No build step: GitHub Pages serves this folder as it is.

When you change any file, also raise `VERSION` in `sw.js`, or phones will keep the old copy.
