
# Musodoro

This project contains a prototype backend (Flask + SocketIO) that reads an LSL EEG stream (BlueMuse), computes band powers per-second and streams them to a React frontend.

## How it works (overview)
- BlueMuse streams Muse2 EEG via LSL to the local machine.
- `backend/app.py` resolves the LSL EEG stream and ingests samples.
- `backend/processing.py` filters data (1-45Hz), computes PSD (Welch) and band powers.
- Backend emits band power updates via SocketIO to the React app.
- React frontend displays band values and shows an on-screen alert when beta_rel exceeds an adaptive threshold.

## Notes & assumptions
- Assumes Muse2 via BlueMuse provides an LSL stream with type 'EEG' and sampling ~256 Hz.
- The backend uses a quick calibration period (~30s) to set a per-user beta threshold (mean + 1.5*std).
- This is a prototype; further improvements: artifact rejection, per-channel handling, better UI, persistent calibration, and safety checks.

## Files created
- backend/app.py
- backend/processing.py
- frontend/src/App.js
- frontend/src/index.js
- frontend/package.json
