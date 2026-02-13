const express = require('express');
const WebSocket = require('ws');
const cors = require('cors');
const { spawn } = require('child_process');
const path = require('path');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());

// Workload classification rules
const workloadClassifier = {
    interactive: ['chrome', 'msedge', 'firefox', 'explorer', 'Code', 'devenv', 'notepad', 'discord', 'slack'],
    batch: ['SearchIndexer', 'MsMpEng', 'TiWorker', 'WmiPrvSE', 'svchost'],
    realtime: ['audiodg', 'dwm', 'csrss', 'Zoom', 'Teams', 'spotify'],
    ml: ['python', 'node', 'java', 'dotnet']
};

function classifyProcess(processName) {
    for (const [category, patterns] of Object.entries(workloadClassifier)) {
        if (patterns.some(pattern => processName.toLowerCase().includes(pattern.toLowerCase()))) {
            return category;
        }
    }
    return 'batch'; // Default classification
}

// Global state for latest data
let currentSystemState = {
    systemMetrics: { cpuUtilization: 0, memoryUsedGB: 0, processCount: 0 },
    processes: []
};
let psProcess = null;

function startProcessMonitor() {
    if (psProcess) return;

    const psScript = path.join(__dirname, 'process-monitor.ps1');
    console.log(`Starting background process monitor: ${psScript}`);

    psProcess = spawn('powershell.exe', [
        '-ExecutionPolicy', 'Bypass',
        '-File', psScript
    ]);

    let buffer = '';

    psProcess.stdout.on('data', (data) => {
        buffer += data.toString();

        // Split by newline to find complete JSON objects
        // The PS script outputs one JSON object per line (via Write-Output)
        // or we might get partial chunks. 
        // NOTE: ConvertTo-Json -Compress usually outputs one line.

        let lines = buffer.split('\n');

        // Keep the last partial line in the buffer
        buffer = lines.pop(); // The last element is either empty (if ended with \n) or incomplete

        for (const line of lines) {
            if (!line.trim()) continue;

            try {
                const rawData = JSON.parse(line.trim());

                // Enhance data with classification
                if (rawData.processes) {
                    rawData.processes = rawData.processes.map(proc => ({
                        ...proc,
                        // If it has a window (isApp), force it to interactive. Otherwise fallback to name-based classifier.
                        class: proc.isApp ? 'interactive' : classifyProcess(proc.name),
                        state: proc.threads > 0 ? 'R' : 'W'
                    }));
                }

                currentSystemState = rawData;
                broadcastUpdate(rawData);

            } catch (err) {
                // Ignore partial JSON parse errors usually
                console.error('Error parsing process data chunk:', err.message);
            }
        }
    });

    psProcess.stderr.on('data', (data) => {
        console.error(`PS Error: ${data}`);
    });

    psProcess.on('close', (code) => {
        console.log(`Process monitor exited with code ${code}`);
        psProcess = null;
        // Auto-restart after delay if it crashes
        setTimeout(startProcessMonitor, 2000);
    });
}

// WebSocket server
const server = app.listen(PORT, () => {
    console.log(`AISK Backend Server running on http://localhost:${PORT}`);
    console.log(`REST API: http://localhost:${PORT}/api/processes`);
    console.log(`WebSocket: ws://localhost:${PORT}`);

    // Start the monitor immediately
    startProcessMonitor();
});

const wss = new WebSocket.Server({ server });

function broadcastUpdate(data) {
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({ type: 'update', data }));
        }
    });
}

wss.on('connection', (ws) => {
    console.log('WebSocket client connected');

    // Send latest available data immediately
    ws.send(JSON.stringify({ type: 'snapshot', data: currentSystemState }));

    ws.on('message', (message) => {
        // Handle pause/resume if needed, though continuous stream makes this simpler
    });
});

// REST API fallback
app.get('/api/processes', (req, res) => {
    res.json(currentSystemState);
});

app.get('/health', (req, res) => {
    res.json({ status: 'ok', monitorRunning: !!psProcess });
});
