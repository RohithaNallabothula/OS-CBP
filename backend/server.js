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
    interactive: ['chrome', 'msedge', 'firefox', 'explorer', 'Code', 'devenv', 'notepad'],
    batch: ['SearchIndexer', 'MsMpEng', 'TiWorker', 'WmiPrvSE', 'svchost'],
    realtime: ['audiodg', 'dwm', 'csrss', 'Zoom', 'Teams'],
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

function getProcessData() {
    return new Promise((resolve, reject) => {
        const psScript = path.join(__dirname, 'process-monitor.ps1');
        const ps = spawn('powershell.exe', [
            '-ExecutionPolicy', 'Bypass',
            '-File', psScript
        ]);

        let output = '';
        let errorOutput = '';

        ps.stdout.on('data', (data) => {
            output += data.toString();
        });

        ps.stderr.on('data', (data) => {
            errorOutput += data.toString();
        });

        ps.on('close', (code) => {
            if (code !== 0) {
                reject(new Error(`PowerShell exited with code ${code}: ${errorOutput}`));
            } else {
                try {
                    const data = JSON.parse(output);
                    
                    // Add workload classification
                    data.processes = data.processes.map(proc => ({
                        ...proc,
                        class: classifyProcess(proc.name),
                        state: proc.threads > 0 ? 'R' : 'W'
                    }));
                    
                    resolve(data);
                } catch (err) {
                    reject(new Error(`Failed to parse JSON: ${err.message}`));
                }
            }
        });
    });
}

// REST API endpoint
app.get('/api/processes', async (req, res) => {
    try {
        const data = await getProcessData();
        res.json(data);
    } catch (error) {
        console.error('Error fetching process data:', error);
        res.status(500).json({ error: error.message });
    }
});

// Health check
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Start HTTP server
const server = app.listen(PORT, () => {
    console.log(`AISK Backend Server running on http://localhost:${PORT}`);
    console.log(`REST API: http://localhost:${PORT}/api/processes`);
    console.log(`WebSocket: ws://localhost:${PORT}`);
});

// WebSocket server
const wss = new WebSocket.Server({ server });

wss.on('connection', (ws) => {
    console.log('WebSocket client connected');
    
    let intervalId;
    
    // Send initial data immediately
    getProcessData()
        .then(data => {
            ws.send(JSON.stringify({ type: 'snapshot', data }));
        })
        .catch(err => {
            ws.send(JSON.stringify({ type: 'error', message: err.message }));
        });
    
    // Stream updates every second
    intervalId = setInterval(async () => {
        if (ws.readyState === WebSocket.OPEN) {
            try {
                const data = await getProcessData();
                ws.send(JSON.stringify({ type: 'update', data }));
            } catch (error) {
                ws.send(JSON.stringify({ type: 'error', message: error.message }));
            }
        }
    }, 1000);
    
    ws.on('message', (message) => {
        try {
            const msg = JSON.parse(message);
            if (msg.type === 'pause') {
                clearInterval(intervalId);
                console.log('Data streaming paused');
            } else if (msg.type === 'resume') {
                // Restart interval
                intervalId = setInterval(async () => {
                    if (ws.readyState === WebSocket.OPEN) {
                        try {
                            const data = await getProcessData();
                            ws.send(JSON.stringify({ type: 'update', data }));
                        } catch (error) {
                            ws.send(JSON.stringify({ type: 'error', message: error.message }));
                        }
                    }
                }, 1000);
                console.log('Data streaming resumed');
            }
        } catch (err) {
            console.error('Error parsing message:', err);
        }
    });
    
    ws.on('close', () => {
        clearInterval(intervalId);
        console.log('WebSocket client disconnected');
    });
    
    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
        clearInterval(intervalId);
    });
});

console.log('\n=== AISK Backend Ready ===');
console.log('Monitoring Windows processes in real-time...\n');
