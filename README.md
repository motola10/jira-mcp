# Jira MCP Server + deploy

A Model Context Protocol (MCP) server for integrating AI applications with Jira Cloud, enabling programmatic management of Epics, Stories, Tasks, and Sprints.

## Python Environment Setup

This project uses a Python virtual environment for development. Follow the steps below to set up and activate the Python environment.

### Prerequisites

- Python 3.9 or higher
- Cursor IDE (or VS Code) with Python extension installed

### Step 1: Create Python Virtual Environment

If the virtual environment doesn't exist, create it using:

```bash
python3 -m venv .venv
```

Or on Windows:

```bash
python -m venv .venv
```

This will create a `.venv` directory in the project root containing an isolated Python environment.

### Step 2: Enable Automatic Environment Activation in Cursor/VS Code

To automatically activate the Python virtual environment when opening a terminal in Cursor IDE:

1. Open Cursor IDE settings:
   - Press `Cmd+,` (macOS) or `Ctrl+,` (Windows/Linux)
   - Or go to **Cursor** → **Settings** → **Settings**

2. Search for `python.terminal.activateEnvironment`

3. Check the box to enable **"Python: Terminal Activate Environment"**

   This setting will automatically activate the `.venv` virtual environment whenever you open a new terminal in Cursor IDE.

4. Alternatively, you can add this to your workspace settings (`.vscode/settings.json`):

```json
{
  "python.terminal.activateEnvironment": true
}
```

### Step 3: Manual Activation (Alternative Method)

If automatic activation is not enabled, you can manually activate the virtual environment:

**On macOS/Linux:**
```bash
source .venv/bin/activate
```

**On Windows (Command Prompt):**
```cmd
.venv\Scripts\activate.bat
```

**On Windows (PowerShell):**
```powershell
.venv\Scripts\Activate.ps1
```

After activation, you should see `(.venv)` at the beginning of your terminal prompt, indicating the virtual environment is active.

### Step 4: Verify Installation

To verify the virtual environment is active and working:

```bash
which python    # macOS/Linux - should show path to .venv/bin/python
where python    # Windows - should show path to .venv\Scripts\python.exe
python --version
```

### Deactivating the Virtual Environment

To deactivate the virtual environment (when manually activated):

```bash
deactivate
```

## Project Structure

```
.
├── .venv/                  # Python virtual environment (git-ignored)
├── dev-Repositories/       # Development repositories (git-ignored)
├── docs/                   # Project documentation
│   ├── architecture/       # Architecture documentation
│   ├── prd/                # Product Requirements Documents
│   └── stories/            # User stories
└── README.md               # This file
```

## Additional Resources

- [Project Documentation](./docs/)
- [Architecture Documentation](./docs/architecture.md)
- [Product Requirements Document](./docs/prd.md)

## Notes

- The `.venv` directory is already included in `.gitignore` and will not be committed to version control
- Each developer should create their own virtual environment
- Python packages installed in the virtual environment are isolated to this project



