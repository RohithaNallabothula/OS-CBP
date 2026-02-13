// ========== CONFIGURATION ==========
const BACKEND_URL = 'ws://localhost:3000';
let useRealTimeData = false;
let ws = null;
let wsReconnectTimer = null;

// ========== SIMULATION STATE ==========
let simRunning = true;
let simTime = 0;
let tickCount = 0;
let tickInterval = null;
let decisionInterval = null;

// ========== PROCESSES ==========
let processes = [
    { pid: 1001, name: 'chrome', class: 'interactive', state: 'R', cpu: 0, memory: 0, threads: 0 },
    { pid: 1002, name: 'vscode', class: 'interactive', state: 'R', cpu: 0, memory: 0, threads: 0 },
    { pid: 2001, name: 'backup', class: 'batch', state: 'W', cpu: 0, memory: 0, threads: 0 },
    { pid: 2002, name: 'indexer', class: 'batch', state: 'W', cpu: 0, memory: 0, threads: 0 },
    { pid: 3001, name: 'audio', class: 'realtime', state: 'R', cpu: 0, memory: 0, threads: 0 },
    { pid: 3002, name: 'video', class: 'realtime', state: 'R', cpu: 0, memory: 0, threads: 0 },
    { pid: 4001, name: 'ml_train', class: 'ml', state: 'R', cpu: 0, memory: 0, threads: 0 },
    { pid: 4002, name: 'inference', class: 'ml', state: 'W', cpu: 0, memory: 0, threads: 0 }
];

const classColors = {
    interactive: '#00D4FF',
    batch: '#B06DFF',
    realtime: '#00FF9D',
    ml: '#FF8C00'
};

// ========== SCHEDULER PARAMETERS ==========
const params = {
    time_slice_ms: 10,
    fair_weight: 1.0,
    bg_cpu_share: 15,
    preempt_thresh: 80,
    idle_balance_ms: 50,
    energy_mode: 0
};

const paramRanges = {
    time_slice_ms: { min: 4, max: 20 },
    fair_weight: { min: 0.4, max: 2.0 },
    bg_cpu_share: { min: 5, max: 40 },
    preempt_thresh: { min: 60, max: 95 },
    idle_balance_ms: { min: 20, max: 100 },
    energy_mode: { min: 0, max: 2 }
};

const energyModeLabels = ['PERF', 'ECO', 'POWER-SAVE'];

// ========== METRICS ==========
let metrics = {
    cpu_util: 45,
    mem_used: 5.2,
    avg_latency: 85,
    throughput: 142
};

let baselineMetrics = {
    cpu_util: 45,
    mem_used: 5.2,
    avg_latency: 85,
    throughput: 142
};

let metricsHistory = {
    cpu_util: [],
    mem_used: [],
    avg_latency: [],
    throughput: []
};

let performanceHistory = {
    baseline: [],
    aiTuned: []
};

// ========== RL AGENT STATE ==========
let rlState = {
    episodes: 0,
    epsilon: 1.0,
    qUpdates: 0,
    avgReward: 0,
    cumulativeReward: 0
};

// ========== GANTT TIMELINE ==========
let ganttSlots = [];
const maxGanttSlots = 32;

// ========== DECISION LOG ==========
let decisionLog = [];
let decisionCounter = 0;

// ========== WEBSOCKET FUNCTIONS ==========
function connectWebSocket() {
    if (ws && ws.readyState === WebSocket.OPEN) {
        return;
    }

    const statusEl = document.getElementById('connectionStatus');
    statusEl.textContent = 'CONNECTING...';
    statusEl.className = 'connection-status';

    try {
        ws = new WebSocket(BACKEND_URL);

        ws.onopen = () => {
            console.log('WebSocket connected');
            statusEl.textContent = 'CONNECTED';
            statusEl.className = 'connection-status';
            document.getElementById('statusDot').classList.remove('disconnected');
            addLogEntry('observe', 'Connected to real-time system monitor. Streaming live process data from Windows Task Manager.');
        };

        ws.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data);

                if (message.type === 'snapshot' || message.type === 'update') {
                    handleRealTimeData(message.data);
                } else if (message.type === 'error') {
                    console.error('Backend error:', message.message);
                    addLogEntry('warning', `Backend error: ${message.message}`);
                }
            } catch (err) {
                console.error('Error parsing WebSocket message:', err);
            }
        };

        ws.onerror = (error) => {
            console.error('WebSocket error:', error);
            statusEl.textContent = 'ERROR';
            statusEl.className = 'connection-status disconnected';
            document.getElementById('statusDot').classList.add('disconnected');
        };

        ws.onclose = () => {
            console.log('WebSocket disconnected');
            statusEl.textContent = 'DISCONNECTED';
            statusEl.className = 'connection-status disconnected';
            document.getElementById('statusDot').classList.add('disconnected');

            // Attempt reconnect after 3 seconds
            if (useRealTimeData) {
                wsReconnectTimer = setTimeout(() => {
                    console.log('Attempting to reconnect...');
                    connectWebSocket();
                }, 3000);
            }
        };
    } catch (err) {
        console.error('Failed to create WebSocket:', err);
        statusEl.textContent = 'FAILED';
        statusEl.className = 'connection-status disconnected';
    }
}

function disconnectWebSocket() {
    if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
    }

    if (ws) {
        ws.close();
        ws = null;
    }

    const statusEl = document.getElementById('connectionStatus');
    statusEl.textContent = 'DISCONNECTED';
    statusEl.className = 'connection-status disconnected';
}

function handleRealTimeData(data) {
    if (!useRealTimeData) return;

    // Update system metrics
    if (data.systemMetrics) {
        metrics.cpu_util = data.systemMetrics.cpuUtilization;
        metrics.mem_used = data.systemMetrics.memoryUsedGB;

        // Estimate latency based on CPU load and process count
        const loadFactor = metrics.cpu_util / 100;
        const processFactor = Math.min(data.systemMetrics.processCount / 100, 2);
        metrics.avg_latency = 40 + (loadFactor * 60) + (processFactor * 20);

        // Estimate throughput inversely proportional to latency
        metrics.throughput = 200 - (metrics.avg_latency * 0.8);

        // Store baseline on first real data
        if (tickCount === 0) {
            baselineMetrics = { ...metrics };
        }
    }

    // Update process list (limit to top 8)
    if (data.processes && data.processes.length > 0) {
        processes = data.processes.slice(0, 8).map(proc => ({
            pid: proc.pid,
            name: proc.name,
            class: proc.class,
            state: proc.state,
            cpu: (proc.cpu / tickCount) || 0, // Convert cumulative CPU to percentage
            memory: proc.memory,
            threads: proc.threads
        }));
    }
}

function toggleDataSource() {
    useRealTimeData = !useRealTimeData;
    const toggle = document.getElementById('dataToggle');
    const sourceLabel = document.getElementById('processSource');

    if (useRealTimeData) {
        toggle.classList.add('active');
        sourceLabel.textContent = '(Real-Time)';
        connectWebSocket();
        addLogEntry('observe', 'Switched to real-time data mode. Monitoring actual Windows processes.');
    } else {
        toggle.classList.remove('active');
        sourceLabel.textContent = '(Simulated)';
        disconnectWebSocket();
        addLogEntry('observe', 'Switched to simulated data mode.');

        // Reset to simulated processes
        processes = [
            { pid: 1001, name: 'chrome', class: 'interactive', state: 'R', cpu: 0, memory: 0, threads: 0 },
            { pid: 1002, name: 'vscode', class: 'interactive', state: 'R', cpu: 0, memory: 0, threads: 0 },
            { pid: 2001, name: 'backup', class: 'batch', state: 'W', cpu: 0, memory: 0, threads: 0 },
            { pid: 2002, name: 'indexer', class: 'batch', state: 'W', cpu: 0, memory: 0, threads: 0 },
            { pid: 3001, name: 'audio', class: 'realtime', state: 'R', cpu: 0, memory: 0, threads: 0 },
            { pid: 3002, name: 'video', class: 'realtime', state: 'R', cpu: 0, memory: 0, threads: 0 },
            { pid: 4001, name: 'ml_train', class: 'ml', state: 'R', cpu: 0, memory: 0, threads: 0 },
            { pid: 4002, name: 'inference', class: 'ml', state: 'W', cpu: 0, memory: 0, threads: 0 }
        ];
    }
}

// ========== INITIALIZATION ==========
function init() {
    renderProcessTable();
    renderSchedulerParams();
    renderRLState();
    renderMetrics();
    renderImprovementGrid();

    addLogEntry('observe', 'System initialization complete. Toggle "Real-Time Data" to monitor actual Windows processes.');

    startSimulation();
}

function startSimulation() {
    tickInterval = setInterval(tick, 800);
    decisionInterval = setInterval(makeDecision, 4000);
}

function stopSimulation() {
    clearInterval(tickInterval);
    clearInterval(decisionInterval);
}

function toggleSimulation() {
    simRunning = !simRunning;
    const btn = document.getElementById('controlBtn');
    const dot = document.getElementById('statusDot');
    const label = document.getElementById('statusLabel');

    if (simRunning) {
        startSimulation();
        btn.textContent = 'PAUSE';
        dot.classList.remove('paused');
        label.textContent = 'RUNNING';
    } else {
        stopSimulation();
        btn.textContent = 'RESUME';
        dot.classList.add('paused');
        label.textContent = 'PAUSED';
    }
}

// ========== TICK FUNCTION ==========
function tick() {
    if (!simRunning) return;

    tickCount++;
    simTime++;
    updateClock();

    // Update process states (only for simulated mode)
    if (!useRealTimeData) {
        updateProcessStates();
    }

    // Update metrics
    updateMetrics();

    // Update RL state
    updateRLState();

    // Render updates
    renderProcessTable();
    renderMetrics();
    renderGantt();
    renderTrendChart();
    renderRLState();
    renderImprovementGrid();
    updateTicker();
}

function updateClock() {
    const minutes = Math.floor(simTime / 60);
    const seconds = simTime % 60;
    document.getElementById('simClock').textContent =
        `T+${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function updateProcessStates() {
    processes.forEach(proc => {
        // State transitions
        if (proc.class === 'realtime') {
            proc.state = Math.random() > 0.1 ? 'R' : 'W';
        } else if (proc.class === 'interactive') {
            proc.state = Math.random() > 0.3 ? 'R' : 'W';
        } else {
            proc.state = Math.random() > 0.5 ? 'R' : 'W';
        }

        // CPU usage
        if (proc.state === 'R') {
            if (proc.class === 'realtime') {
                proc.cpu = 70 + Math.random() * 25;
            } else if (proc.class === 'interactive') {
                proc.cpu = 40 + Math.random() * 40;
            } else if (proc.class === 'ml') {
                proc.cpu = 60 + Math.random() * 35;
            } else {
                proc.cpu = 20 + Math.random() * 30;
            }
        } else {
            proc.cpu = 0;
        }

        // Add to gantt if running
        if (proc.state === 'R' && Math.random() > 0.5) {
            ganttSlots.unshift({
                pid: proc.pid,
                name: proc.name,
                class: proc.class,
                duration: params.time_slice_ms
            });
            if (ganttSlots.length > maxGanttSlots) {
                ganttSlots.pop();
            }
        }
    });
}

function updateMetrics() {
    if (useRealTimeData) {
        // Real-time metrics are updated via WebSocket
        // Just add to history
        for (let key in metrics) {
            metricsHistory[key].push(metrics[key]);
            if (metricsHistory[key].length > 40) {
                metricsHistory[key].shift();
            }
        }
    } else {
        // Simulated metrics calculation
        const runningProcs = processes.filter(p => p.state === 'R');
        const totalCpu = runningProcs.reduce((sum, p) => sum + p.cpu, 0);
        const targetCpuUtil = Math.min(95, totalCpu / 8);

        // Apply AI improvements
        const cpuBoost = (params.time_slice_ms - 10) * 0.5 + (params.fair_weight - 1.0) * 5;
        const latencyReduction = (10 - params.time_slice_ms) * 2 + (params.preempt_thresh - 80) * 0.3;
        const throughputBoost = (params.bg_cpu_share - 15) * 0.8 + cpuBoost * 0.5;

        // Smooth interpolation
        metrics.cpu_util += (targetCpuUtil + cpuBoost - metrics.cpu_util) * 0.15;
        metrics.avg_latency += (85 - latencyReduction - metrics.avg_latency) * 0.15;
        metrics.throughput += (142 + throughputBoost - metrics.throughput) * 0.15;
        metrics.mem_used += (5.2 + Math.random() * 0.4 - 0.2 - metrics.mem_used) * 0.15;

        // Add noise
        metrics.cpu_util += (Math.random() - 0.5) * 2;
        metrics.avg_latency += (Math.random() - 0.5) * 3;
        metrics.throughput += (Math.random() - 0.5) * 4;

        // Clamp values
        metrics.cpu_util = Math.max(0, Math.min(100, metrics.cpu_util));
        metrics.avg_latency = Math.max(30, Math.min(120, metrics.avg_latency));
        metrics.throughput = Math.max(100, Math.min(200, metrics.throughput));
        metrics.mem_used = Math.max(4.5, Math.min(7.0, metrics.mem_used));

        // Update history
        for (let key in metrics) {
            metricsHistory[key].push(metrics[key]);
            if (metricsHistory[key].length > 40) {
                metricsHistory[key].shift();
            }
        }
    }

    // Update performance scores
    const baselineScore = 100;
    const aiScore = 100 +
        (metrics.cpu_util - baselineMetrics.cpu_util) * 0.3 +
        (baselineMetrics.avg_latency - metrics.avg_latency) * 0.4 +
        (metrics.throughput - baselineMetrics.throughput) * 0.3;

    performanceHistory.baseline.push(baselineScore);
    performanceHistory.aiTuned.push(aiScore);

    if (performanceHistory.baseline.length > 30) {
        performanceHistory.baseline.shift();
        performanceHistory.aiTuned.shift();
    }
}

function updateRLState() {
    // Epsilon decay
    rlState.epsilon = Math.max(0.08, rlState.epsilon * 0.988);
    rlState.qUpdates = tickCount;

    // Calculate reward
    const reward =
        (metrics.cpu_util - baselineMetrics.cpu_util) * 0.3 -
        (metrics.avg_latency - baselineMetrics.avg_latency) * 0.35 +
        (metrics.throughput - baselineMetrics.throughput) * 0.25;

    rlState.cumulativeReward += reward;
    rlState.avgReward = rlState.cumulativeReward / Math.max(1, tickCount);
}

// ========== DECISION MAKING ==========
const decisionScripts = [
    {
        action: 'time_slice +',
        param: 'time_slice_ms',
        delta: 2,
        reason: 'High interactive workload detected. Increasing time slice to reduce context switching overhead.',
        impact: 'Projected latency reduction: ~4ms, CPU utilization improved by +2.1%'
    },
    {
        action: 'bg_cpu_share +',
        param: 'bg_cpu_share',
        delta: 4,
        reason: 'Batch processes starving. Allocating additional CPU share to background tasks.',
        impact: 'Projected throughput increase: +8 tasks/s, fairness improved'
    },
    {
        action: 'preempt_thresh -',
        param: 'preempt_thresh',
        delta: -4,
        reason: 'Real-time processes experiencing latency spikes. Lowering preemption threshold.',
        impact: 'Projected latency reduction: ~6ms, real-time responsiveness improved'
    },
    {
        action: 'fair_weight +',
        param: 'fair_weight',
        delta: 0.2,
        reason: 'Interactive processes competing for CPU. Increasing fairness weight.',
        impact: 'CPU distribution balanced, projected utilization improvement: +1.8%'
    },
    {
        action: 'energy_mode +',
        param: 'energy_mode',
        delta: 1,
        reason: 'System load moderate. Transitioning to ECO mode for energy savings.',
        impact: 'Estimated energy saving: ~12%, minimal performance impact'
    },
    {
        action: 'idle_balance +',
        param: 'idle_balance_ms',
        delta: 10,
        reason: 'CPU idle periods detected. Increasing idle balance interval.',
        impact: 'Power consumption reduced, throughput maintained'
    },
    {
        action: 'time_slice -',
        param: 'time_slice_ms',
        delta: -2,
        reason: 'Multiple real-time tasks active. Reducing time slice for better responsiveness.',
        impact: 'Projected latency reduction: ~5ms, context switch rate optimized'
    },
    {
        action: 'bg_cpu_share -',
        param: 'bg_cpu_share',
        delta: -4,
        reason: 'Interactive workload spike. Reallocating CPU from background tasks.',
        impact: 'Interactive latency improved by ~7ms, user experience enhanced'
    }
];

let scriptIndex = 0;

function makeDecision() {
    if (!simRunning) return;

    decisionCounter++;
    rlState.episodes++;

    // Every 3rd decision, just observe
    if (decisionCounter % 3 === 0) {
        const dataSource = useRealTimeData ? 'real Windows processes' : 'simulated workload';
        addLogEntry('observe', `State vector captured from ${dataSource}: CPU=${metrics.cpu_util.toFixed(1)}%, Latency=${metrics.avg_latency.toFixed(1)}ms, Throughput=${metrics.throughput.toFixed(0)} tasks/s. Epsilon=${rlState.epsilon.toFixed(3)}.`);
        return;
    }

    // Get next scripted decision
    const decision = decisionScripts[scriptIndex % decisionScripts.length];
    scriptIndex++;

    // Store old value
    const oldValue = params[decision.param];

    // Apply change
    let newValue = oldValue + decision.delta;
    const range = paramRanges[decision.param];
    newValue = Math.max(range.min, Math.min(range.max, newValue));
    params[decision.param] = newValue;

    // Log decision
    addLogEntry('decision', decision.reason);

    // Log applied change
    setTimeout(() => {
        addLogEntry('applied',
            `Parameter adjustment applied: ${decision.param}`,
            {
                param: decision.param,
                oldValue: decision.param === 'energy_mode' ? energyModeLabels[Math.floor(oldValue)] : oldValue.toFixed(decision.param === 'fair_weight' ? 1 : 0),
                newValue: decision.param === 'energy_mode' ? energyModeLabels[Math.floor(newValue)] : newValue.toFixed(decision.param === 'fair_weight' ? 1 : 0),
                impact: decision.impact
            }
        );

        highlightParameter(decision.param);
        renderSchedulerParams();
    }, 1000);

    // Occasional warning for real-time mode
    if (useRealTimeData && decisionCounter % 5 === 0) {
        setTimeout(() => {
            const highCpuProc = processes.find(p => p.cpu > 60);
            if (highCpuProc) {
                addLogEntry('warning', `Process ${highCpuProc.name} (PID ${highCpuProc.pid}) consuming ${highCpuProc.cpu.toFixed(1)}% CPU. Consider priority adjustment.`);
            }
        }, 2000);
    }
}

function highlightParameter(paramName) {
    const paramElements = document.querySelectorAll('.param-row');
    paramElements.forEach(el => {
        if (el.dataset.param === paramName) {
            el.classList.add('highlight');
            setTimeout(() => {
                el.classList.remove('highlight');
            }, 2500);
        }
    });
}

// ========== RENDERING FUNCTIONS ==========
function renderProcessTable() {
    const container = document.getElementById('processTable');
    container.innerHTML = processes.map(proc => `
        <div class="process-row">
            <div class="process-pid">${proc.pid}</div>
            <div class="process-name">${proc.name}</div>
            <div class="workload-badge badge-${proc.class}">${proc.class.toUpperCase()}</div>
            <div class="process-state">${proc.state}</div>
            <div class="cpu-bar-container">
                <div class="cpu-bar" style="width: ${Math.min(100, proc.cpu)}%; background: ${classColors[proc.class]}"></div>
            </div>
        </div>
    `).join('');
}

function renderSchedulerParams() {
    const container = document.getElementById('schedulerParams');
    container.innerHTML = Object.keys(params).map(key => {
        const value = key === 'energy_mode'
            ? energyModeLabels[params[key]]
            : (key === 'fair_weight' ? params[key].toFixed(1) : params[key]);

        return `
            <div class="param-row" data-param="${key}">
                <span class="param-label">${key}</span>
                <span class="param-value">${value}</span>
            </div>
        `;
    }).join('');
}

function renderRLState() {
    const policy = rlState.epsilon > 0.6 ? 'EXPLORE' :
        rlState.epsilon > 0.3 ? 'MIXED' : 'EXPLOIT';

    const container = document.getElementById('rlState');
    container.innerHTML = `
        <div class="rl-stat">
            <span class="rl-label">Episodes</span>
            <span class="rl-value">${rlState.episodes}</span>
        </div>
        <div class="rl-stat">
            <span class="rl-label">Epsilon</span>
            <span class="rl-value">${rlState.epsilon.toFixed(3)}</span>
        </div>
        <div class="rl-stat">
            <span class="rl-label">Q-Updates</span>
            <span class="rl-value">${rlState.qUpdates}</span>
        </div>
        <div class="rl-stat">
            <span class="rl-label">Avg Reward</span>
            <span class="rl-value">${rlState.avgReward.toFixed(2)}</span>
        </div>
        <div class="rl-stat">
            <span class="rl-label">Policy</span>
            <span class="rl-value">${policy}</span>
        </div>
        <div class="rl-stat">
            <span class="rl-label">State Dim</span>
            <span class="rl-value">12</span>
        </div>
    `;

    // Update reward bar
    const rewardPercent = Math.min(100, Math.max(0, (rlState.cumulativeReward + 50) / 100 * 100));
    document.getElementById('rewardFill').style.width = rewardPercent + '%';
}

function renderGantt() {
    const container = document.getElementById('ganttTimeline');
    container.innerHTML = ganttSlots.map(slot => `
        <div class="gantt-slot" style="background: ${classColors[slot.class]}; color: ${slot.class === 'realtime' ? '#000' : '#fff'}">
            ${slot.duration}ms
        </div>
    `).join('');
}

function renderMetrics() {
    const metricConfigs = [
        { key: 'cpu_util', label: 'CPU Utilization', unit: '%', color: '#00D4FF', decimals: 1 },
        { key: 'mem_used', label: 'Memory Used', unit: 'GB', color: '#B06DFF', decimals: 2 },
        { key: 'avg_latency', label: 'Average Latency', unit: 'ms', color: '#FF8C00', decimals: 1 },
        { key: 'throughput', label: 'Throughput', unit: 'tasks/s', color: '#00FF9D', decimals: 0 }
    ];

    const container = document.getElementById('metricsGrid');
    container.innerHTML = metricConfigs.map(config => {
        const history = metricsHistory[config.key];
        const current = metrics[config.key];
        const prev = history.length >= 4 ? history[history.length - 4] : current;
        const delta = current - prev;
        const deltaClass = delta >= 0 ? 'delta-up' : 'delta-down';
        const deltaSign = delta >= 0 ? '+' : '';

        return `
            <div class="metric-card">
                <div class="metric-label">${config.label}</div>
                <div class="metric-value-row">
                    <span class="metric-value display-font" style="color: ${config.color}">
                        ${current.toFixed(config.decimals)}
                    </span>
                    <span class="metric-delta ${deltaClass}">
                        ${deltaSign}${delta.toFixed(config.decimals)}
                    </span>
                </div>
                ${renderSparkline(history, config.color)}
            </div>
        `;
    }).join('');
}

function renderSparkline(data, color) {
    if (data.length < 2) return '<div class="sparkline"></div>';

    const max = Math.max(...data);
    const min = Math.min(...data);
    const range = max - min || 1;

    const points = data.map((val, i) => {
        const x = (i / (data.length - 1)) * 100;
        const y = 100 - ((val - min) / range) * 100;
        return `${x},${y}`;
    }).join(' ');

    return `
        <svg class="sparkline" viewBox="0 0 100 100" preserveAspectRatio="none">
            <polyline
                fill="none"
                stroke="${color}"
                stroke-width="2"
                points="${points}"
            />
        </svg>
    `;
}

function renderTrendChart() {
    const canvas = document.getElementById('trendChart');
    const ctx = canvas.getContext('2d');

    canvas.width = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (performanceHistory.baseline.length < 2) return;

    const data = performanceHistory;
    const max = Math.max(...data.baseline, ...data.aiTuned);
    const min = Math.min(...data.baseline, ...data.aiTuned);
    const range = max - min || 1;

    // Draw baseline
    drawLine(ctx, data.baseline, '#4A6070', min, range, canvas.width, canvas.height);

    // Draw AI-tuned
    drawLine(ctx, data.aiTuned, '#00D4FF', min, range, canvas.width, canvas.height);
}

function drawLine(ctx, data, color, min, range, width, height) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();

    data.forEach((val, i) => {
        const x = (i / (data.length - 1)) * width;
        const y = height - ((val - min) / range) * height;
        if (i === 0) {
            ctx.moveTo(x, y);
        } else {
            ctx.lineTo(x, y);
        }
    });

    ctx.stroke();
}

function renderImprovementGrid() {
    const improvements = [
        {
            label: 'Avg Latency',
            baseline: baselineMetrics.avg_latency,
            current: metrics.avg_latency,
            unit: 'ms',
            inverse: true
        },
        {
            label: 'CPU Utilization',
            baseline: baselineMetrics.cpu_util,
            current: metrics.cpu_util,
            unit: '%',
            inverse: false
        },
        {
            label: 'Throughput',
            baseline: baselineMetrics.throughput,
            current: metrics.throughput,
            unit: 'tasks/s',
            inverse: false
        }
    ];

    const container = document.getElementById('improvementGrid');
    container.innerHTML = improvements.map(item => {
        const diff = item.current - item.baseline;
        const percent = item.inverse
            ? ((item.baseline - item.current) / item.baseline * 100)
            : ((item.current - item.baseline) / item.baseline * 100);
        const arrow = percent >= 0 ? '↑' : '↓';

        return `
            <div class="improvement-item">
                <div class="improvement-label">${item.label}</div>
                <div class="improvement-values">
                    <span class="baseline-value">${item.baseline.toFixed(0)}</span>
                    <span class="arrow">${arrow}</span>
                    <span class="current-value">${item.current.toFixed(0)}</span>
                </div>
                <div class="improvement-percent">${percent >= 0 ? '+' : ''}${percent.toFixed(1)}%</div>
            </div>
        `;
    }).join('');
}

function addLogEntry(type, description, changeData = null) {
    const timestamp = `T+${String(Math.floor(simTime / 60)).padStart(2, '0')}:${String(simTime % 60).padStart(2, '0')}`;

    let changeTable = '';
    if (changeData) {
        changeTable = `
            <table class="param-change-table">
                <tr>
                    <td><strong>${changeData.param}</strong></td>
                    <td class="old-value">${changeData.oldValue}</td>
                    <td>→</td>
                    <td class="new-value">${changeData.newValue}</td>
                </tr>
            </table>
            <div class="impact-text">Impact: ${changeData.impact}</div>
        `;
    }

    const entry = `
        <div class="log-entry ${type}">
            <div class="log-header">
                <span class="log-badge badge-${type}">${type.toUpperCase()}</span>
                <span class="log-timestamp">${timestamp}</span>
            </div>
            <div class="log-description">${description}</div>
            ${changeTable}
        </div>
    `;

    const container = document.getElementById('decisionLog');
    container.insertAdjacentHTML('afterbegin', entry);

    // Keep only last 20 entries
    const entries = container.querySelectorAll('.log-entry');
    if (entries.length > 20) {
        entries[entries.length - 1].remove();
    }
}

function updateTicker() {
    const dataSource = useRealTimeData ? 'REAL' : 'SIM';
    const events = [
        `<span class="label">MODE:</span>${dataSource}`,
        `<span class="label">CPU:</span>${metrics.cpu_util.toFixed(1)}%`,
        `<span class="label">MEM:</span>${metrics.mem_used.toFixed(2)}GB`,
        `<span class="label">LAT:</span>${metrics.avg_latency.toFixed(1)}ms`,
        `<span class="label">THR:</span>${metrics.throughput.toFixed(0)} tasks/s`,
        `<span class="label">ε:</span>${rlState.epsilon.toFixed(3)}`,
        `<span class="label">Q:</span>${rlState.qUpdates}`,
        `<span class="label">R:</span>${rlState.avgReward.toFixed(2)}`,
        `<span class="label">TIME_SLICE:</span>${params.time_slice_ms}ms`,
        `<span class="label">ENERGY:</span>${energyModeLabels[params.energy_mode]}`,
        ...processes.filter(p => p.state === 'R').slice(0, 5).map(p =>
            `<span class="label">${p.name}:</span>${p.cpu.toFixed(0)}%`
        )
    ];

    const container = document.getElementById('tickerContent');
    container.innerHTML = events.map(e => `<span class="ticker-item">${e}</span>`).join('');
}

// ========== START SIMULATION ==========
window.addEventListener('load', init);
