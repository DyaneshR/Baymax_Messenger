# Messenger

A FastAPI nickname puzzle, animated envelope, and friendship letter. The sample nickname is **Mochi**.

## Run the sample locally in PowerShell

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt uvicorn
$env:MESSENGER_DEMO_ONLY = '1'
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000/. Demo mode uses fictional content and lets you try the rating without cloud storage.

To customize the note locally, copy `delivery.example.json` to `delivery.json`, edit the `letter` paragraphs, clear `MESSENGER_DEMO_ONLY`, and restart the server. Git ignores the local delivery file.
