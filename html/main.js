// ========================================
// P2P Chat
// Connection, retry, and recovery control
// ========================================

// ========================================
// DOM references
// ========================================

const myId = document.getElementById("my-id");
const peerIdInput = document.getElementById("peer-id");
const connectButton = document.getElementById("connect");
const reconnectButton = document.getElementById("reconnect");
const disconnectButton = document.getElementById("disconnect");
const cancelTransferButton = document.getElementById("cancel-transfer");
const status = document.getElementById("status");

const messageInput = document.getElementById("message");
const sendButton = document.getElementById("send");
const attach = document.getElementById("attach");
const fileInput = document.getElementById("file");
const transferProgress = document.getElementById("transfer-progress");
const transferProgressLabel = document.getElementById("transfer-progress-label");
const transferProgressText = document.getElementById("transfer-progress-text");
const transferProgressFill = document.getElementById("transfer-progress-fill");

const messages = document.getElementById("messages");

// Debug panel
const debugToggle = document.getElementById("debug-toggle");
const debugPanel = document.getElementById("debug-panel");
const debugClose = document.getElementById("debug-close");

const debugPeerStatus =
    document.getElementById("debug-peer-status");

const debugPeerId =
    document.getElementById("debug-peer-id");

const debugIceState =
    document.getElementById("debug-ice-state");

const debugConnectionState =
    document.getElementById("debug-connection-state");

const debugOverallStability =
    document.getElementById("debug-overall-stability");

const debugIceStability =
    document.getElementById("debug-ice-stability");

const debugRouteStability =
    document.getElementById("debug-route-stability");

const debugTotalSent =
    document.getElementById("debug-total-sent");

const debugTotalReceived =
    document.getElementById("debug-total-received");

const debugTransferCount =
    document.getElementById("debug-transfer-count");

const debugFailedRetries =
    document.getElementById("debug-failed-retries");

const debugAverageTransferSize =
    document.getElementById("debug-average-transfer-size");

const debugLastTransfer =
    document.getElementById("debug-last-transfer");

const debugLastTransferSize =
    document.getElementById("debug-last-transfer-size");

const debugSessionBytes =
    document.getElementById("debug-session-bytes");

const debugHost =
    document.getElementById("debug-host");

const debugSrflx =
    document.getElementById("debug-srflx");

const debugRelay =
    document.getElementById("debug-relay");

const debugSelectedRoute =
    document.getElementById("debug-selected-route");

const debugLocalCandidate =
    document.getElementById("debug-local-candidate");

const debugRemoteCandidate =
    document.getElementById("debug-remote-candidate");

const debugRemotePeer =
    document.getElementById("debug-remote-peer");

const debugDetailToggle =
    document.getElementById("debug-detail-toggle");

const debugDetailPanel =
    document.getElementById("debug-detail-panel");

const debugRtt =
    document.getElementById("debug-rtt");

const debugBytesSent =
    document.getElementById("debug-bytes-sent");

const debugBytesReceived =
    document.getElementById("debug-bytes-received");

const debugPacketsLost =
    document.getElementById("debug-packets-lost");

const debugRawStats =
    document.getElementById("debug-raw-stats");

const debugLog =
    document.getElementById("debug-log");

// ========================================
// Connection state management
// ========================================

let connection = null;
let peer = null;
let peerInitPromise = null;
let connectionAttemptTimeout = null;
let connectionRetryTimer = null;
let connectionRetryCount = 0;
let connectionTargetId = null;
let isManualDisconnect = false;
let connectionRetryScheduled = false;
let connectionRetryGeneration = 0;
let cancelTransferRequested = false;
let transferCancelReason = null;

const CONNECTION_STATES = Object.freeze({
    idle: "idle",
    connecting: "connecting",
    connected: "connected",
    failed: "failed",
    disconnected: "disconnected"
});

const DEFAULT_STUN_SERVERS = [
    "stun:stun.l.google.com:19302",
    "stun:stun1.l.google.com:19302"
];

function normalizeStunServers(value) {
    if (!value) {
        return DEFAULT_STUN_SERVERS;
    }

    const entries = Array.isArray(value) ? value : [value];
    const normalized = entries
        .map(item => String(item || "").trim())
        .filter(item => item.includes("stun:") || item.includes("stuns:"));

    return normalized.length ? normalized : DEFAULT_STUN_SERVERS;
}

function getConfiguredStunServers() {
    if (typeof window !== "undefined" && window.STUN_SERVERS) {
        return normalizeStunServers(window.STUN_SERVERS);
    }

    if (typeof globalThis !== "undefined" && globalThis.STUN_SERVERS) {
        return normalizeStunServers(globalThis.STUN_SERVERS);
    }

    return DEFAULT_STUN_SERVERS;
}

function setStunServers(value) {
    const normalized = normalizeStunServers(value);

    if (typeof window !== "undefined") {
        window.STUN_SERVERS = normalized;
    }

    if (typeof globalThis !== "undefined") {
        globalThis.STUN_SERVERS = normalized;
    }

    return normalized;
}

function normalizeTurnConfig(config) {
    if (!config || typeof config !== "object") {
        return null;
    }

    const rawUrls = Array.isArray(config.urls) ? config.urls : (
        config.url ? [config.url] : (
            config.urls ? [config.urls] : []
        )
    );

    const urls = rawUrls
        .map(url => String(url || "").trim())
        .filter(url => url.includes("turn:") || url.includes("turns:"));

    if (!urls.length) {
        return null;
    }

    return {
        urls,
        username: config.username ? String(config.username) : "",
        credential: config.credential ? String(config.credential) : ""
    };
}

function getConfiguredTurnConfig() {
    let config = null;

    if (typeof window !== "undefined") {
        config = window.TURN_CONFIG || null;
    }

    if (!config && typeof globalThis !== "undefined") {
        config = globalThis.TURN_CONFIG || null;
    }

    return normalizeTurnConfig(config);
}

function setTurnConfig(config) {
    const normalized = normalizeTurnConfig(config);

    if (typeof window !== "undefined") {
        window.TURN_CONFIG = normalized;
    }

    if (typeof globalThis !== "undefined") {
        globalThis.TURN_CONFIG = normalized;
    }

    return normalized;
}

function hasTurnCredentialsConfigured() {
    return Boolean(getConfiguredTurnConfig());
}

function getIceServers() {
    const stunServers = getConfiguredStunServers();
    const iceServers = [
        {
            urls: stunServers
        }
    ];

    const config = getConfiguredTurnConfig();

    if (config) {
        iceServers.push({
            urls: config.urls,
            username: config.username || "",
            credential: config.credential || ""
        });
    }

    return iceServers;
}

if (typeof window !== "undefined") {
    window.setStunServers = setStunServers;
    window.setTurnConfig = setTurnConfig;
    window.getConfiguredTurnConfig = getConfiguredTurnConfig;
    window.getConfiguredStunServers = getConfiguredStunServers;
    window.getIceServers = getIceServers;
    window.forceConnectionFailure = function(kind = "connection") {
        const label = String(kind || "connection").toLowerCase();

        if (label === "peer" || label === "peerjs") {
            if (peer && peer.destroy) {
                try {
                    peer.destroy();
                } catch (error) {
                    addDebugLog("Test peer destruction failed: " + String(error));
                }
            }
            peer = null;
            peerInitPromise = null;
            setConnectionStatus("Test: Peer was destroyed", CONNECTION_STATES.failed);
            addSystemMessage("Test: Peer was destroyed. Please check the automatic recovery.");
            return true;
        }

        if (label === "ice" || label === "network") {
            if (connection && connection.peerConnection) {
                const pc = connection.peerConnection;
                try {
                    pc.close();
                } catch (error) {
                    addDebugLog("Test ICE destruction failed: " + String(error));
                }
            }
            setConnectionStatus("Test: ICE connection was destroyed", CONNECTION_STATES.failed);
            addSystemMessage("Test: The ICE connection was destroyed. Please check the automatic recovery.");
            return true;
        }

        if (label === "data" || label === "datachannel") {
            if (connection && connection.close) {
                try {
                    connection.close();
                } catch (error) {
                    addDebugLog("Test DataChannel destruction failed: " + String(error));
                }
            }
            setConnectionStatus("Test: DataChannel was destroyed", CONNECTION_STATES.failed);
            addSystemMessage("Test: The DataChannel was destroyed. Please check the automatic recovery.");
            return true;
        }

        if (connection && connection.peerConnection) {
            try {
                connection.peerConnection.close();
            } catch (error) {
                addDebugLog("Test connection destruction failed: " + String(error));
            }
        }

        setConnectionStatus("Test: Connection was destroyed", CONNECTION_STATES.failed);
        addSystemMessage("Test: The connection was destroyed. Please check the automatic recovery.");
        return true;
    };
    window.disableFailureTest = function() {
        if (typeof globalThis !== "undefined") {
            globalThis.__FORCE_TRANSFER_CORRUPTION__ = false;
            globalThis.__FORCE_RETRY_FAILURE__ = false;
        }
        addSystemMessage("Test failure mode was cleared");
        return true;
    };
}

const ICE_SERVERS = getIceServers();

const STUN_ONLY_MODE = !hasTurnCredentialsConfigured();

const NORMAL_RETRY_LIMIT = 8;
const TURN_FALLBACK_TIMEOUT_MS = 15000;
const FAILURE_ALERT_COOLDOWN_MS = 20000;
let lastFailureAlertAt = 0;
let peerRecoveryInProgress = false;

if (typeof window !== "undefined") {
    const alertHistory = new Map();
    window.__failureAlertHistory = alertHistory;

    window.addEventListener("error", event => {
        const message = event && event.message ? String(event.message) : "Unknown script error";
        const source = event && event.filename ? String(event.filename) : "unknown";
        console.error("Global JS error:", message, source);
        addDebugLog("GLOBAL_ERROR: " + message + " @ " + source);
    });

    window.addEventListener("unhandledrejection", event => {
        const reason = event && event.reason ? String(event.reason) : "Unhandled promise rejection";
        console.error("Unhandled promise rejection:", reason);
        addDebugLog("UNHANDLED_REJECTION: " + reason);
    });
}

function showFailureAlert(reason, detail) {
    const now = Date.now();
    const detailText = detail == null ? "unknown" : String(detail);
    const alertKey = `${String(reason)}|${detailText}`;
    const history = typeof window !== "undefined" && window.__failureAlertHistory ? window.__failureAlertHistory : null;

    if (history) {
        const previousTime = history.get(alertKey) || 0;
        if (now - previousTime < FAILURE_ALERT_COOLDOWN_MS) {
            addDebugLog("Alert suppressed: " + reason + " | " + detailText);
            return false;
        }
        history.set(alertKey, now);
    }

    if (now - lastFailureAlertAt < FAILURE_ALERT_COOLDOWN_MS && !history) {
        addDebugLog("Alert suppressed: " + reason + " | " + detailText);
        return false;
    }

    lastFailureAlertAt = now;
    const fullMessage = `${reason}\n\nDetails: ${detailText}`;

    try {
        alert(fullMessage);
    } catch (error) {
        console.error("Alert failed:", error);
        addDebugLog("Alert execution failed: " + String(error));
    }

    addSystemMessage(reason);
    addDebugLog("ALERT: " + detailText);
    return true;
}

function beginNormalConnectionAttempt(id, isRetry = false) {
    clearConnectionRetryTimer();
    connectionTargetId = id;

    if (!isRetry) {
        connectionRetryCount = 0;
    }

    const statusMessage = isRetry ?
        `Reconnecting... (${connectionRetryCount}/4)` :
        "Connecting to the peer...";

    setConnectionStatus(
        statusMessage,
        CONNECTION_STATES.connecting
    );

    addDebugLog(
        "Connection started: " + id + (isRetry ? " (retry)" : "")
    );

    runtimeStats && (runtimeStats.peer.connectionTarget = id);
    if (typeof window !== "undefined" && window.__p2pDebug) {
        window.__p2pDebug.updatePeer({ connectionTarget: id });
    }
    updateDebugRemotePeer(id);
    startConnectionAttemptTimeout(id);
}

function handleNormalConnectionFailure(id) {
    setConnectionStatus(
        `Connection timed out with peer: ${id}`,
        CONNECTION_STATES.failed
    );

    addDebugLog(
        "Connection timeout: " + id
    );

    if (connectionTargetId) {
        applyNetworkFallbackStrategy(connection, connectionRetryCount + 1).catch(error => {
            addDebugLog("Fallback decision failed during timeout handling: " + String(error));
        });
        scheduleConnectionRetry(connectionTargetId);
    }
}

function getCandidateTypesFromStats(stats) {
    const types = new Set();

    if (!stats) {
        return [];
    }

    stats.forEach(report => {
        if (
            report.type === "local-candidate" ||
            report.type === "remote-candidate"
        ) {
            const candidateType =
                typeof report.candidateType === "string" ?
                    report.candidateType.trim() :
                    "";

            if (candidateType) {
                types.add(candidateType);
            }
        }
    });

    return [...types];
}

async function evaluateNetworkFailure(conn, retryCount = connectionRetryCount) {
    const pc = conn && conn.peerConnection ? conn.peerConnection : null;
    let candidateTypes = [];

    if (pc && typeof pc.getStats === "function") {
        try {
            const stats = await pc.getStats();
            candidateTypes = getCandidateTypesFromStats(stats);
        } catch (error) {
            addDebugLog("Failed to collect network strategy stats: " + String(error));
        }
    }

    const decision = {
        iceState: pc ? pc.iceConnectionState : null,
        connectionState: pc ? pc.connectionState : null,
        candidateTypes,
        retryCount,
        turnConfigured: hasTurnCredentialsConfigured(),
        hasRelayCandidate: candidateTypes.includes("relay")
    };

    const reason =
        typeof window !== "undefined" &&
        typeof window.evaluateConnectionFailureReason === "function" ?
            window.evaluateConnectionFailureReason(decision) :
            (decision.iceState === "failed" || decision.connectionState === "failed" ?
                (decision.turnConfigured ? "turn-needed" : "nat-or-firewall-blocked") :
                "stun-not-yet-tested");

    const plan =
        typeof window !== "undefined" &&
        typeof window.getFallbackPlan === "function" ?
            window.getFallbackPlan(decision) :
            (retryCount === 0 ? "stun-check" : (decision.turnConfigured ? "turn-retry" : "relay-fallback"));

    return {
        reason,
        plan,
        decision
    };
}

function shouldUseTurn(conn) {
    if (!conn || !conn.peerConnection) {
        return false;
    }

    const pc = conn.peerConnection;

    return (
        pc.iceConnectionState === "failed" ||
        pc.connectionState === "failed" ||
        pc.iceConnectionState === "disconnected" ||
        pc.iceConnectionState === "closed" ||
        pc.connectionState === "closed"
    );
}

async function applyNetworkFallbackStrategy(conn, retryCount = connectionRetryCount) {
    if (!conn || !conn.peerConnection) {
        return false;
    }

    const result = await evaluateNetworkFailure(conn, retryCount);

    addDebugLog(
        "Network strategy decision: reason=" + result.reason + ", plan=" + result.plan
    );

    if (result.plan === "turn-retry") {
        if (hasTurnCredentialsConfigured()) {
            addDebugLog("Applying TURN strategy");
            setConnectionStatus(
                "Trying to reconnect via TURN...",
                CONNECTION_STATES.connecting
            );
            return applyTurnFallback(conn);
        }

        addDebugLog("No TURN configuration was found, so relay fallback is selected");
    }

    if (result.plan === "relay-fallback" || result.reason === "nat-or-firewall-blocked") {
        addDebugLog("School or office network restrictions detected; evaluating relay path");

        const turnDisabledMessage =
            "Direct peer-to-peer communication is restricted. No STUN candidates were found and TURN is not configured, so automatic relaying is unavailable. Please retry on another network or configure TURN.";

        setConnectionStatus(
            turnDisabledMessage,
            CONNECTION_STATES.failed
        );
        addSystemMessage(
            turnDisabledMessage
        );
        addDebugLog(
            "No STUN candidates found: NAT / firewall / UDP restriction is likely. Relay unavailable because TURN is not configured."
        );
        return false;
    }

    return false;
}

function setConnectionStatus(message, state = CONNECTION_STATES.idle) {
    status.textContent = message;
    status.dataset.state = state;
}

function setCancelTransferButtonVisible(visible) {
    if (!cancelTransferButton) {
        return;
    }

    cancelTransferButton.hidden = !visible;
    cancelTransferButton.disabled = false;
}

function cancelCurrentTransfer() {
    cancelTransferRequested = true;
    transferCancelReason = "user-cancelled";

    if (cancelTransferButton) {
        cancelTransferButton.disabled = true;
    }

    hideTransferProgress();
    addSystemMessage("Sending was stopped");
    addDebugLog("User-triggered send stop");
}

function clearConnectionAttemptTimeout() {
    if (connectionAttemptTimeout) {
        clearTimeout(connectionAttemptTimeout);
        connectionAttemptTimeout = null;
    }
}

function clearConnectionRetryTimer() {
    if (connectionRetryTimer) {
        clearTimeout(connectionRetryTimer);
        connectionRetryTimer = null;
    }
}

function safeCloseConnectionChannel(conn) {
    if (!conn) {
        return false;
    }

    try {
        if (conn.peerConnection && typeof conn.peerConnection.close === "function") {
            conn.peerConnection.close();
        }
    } catch (error) {
        addDebugLog("peerConnection close failed: " + String(error));
    }

    try {
        if (conn.close && typeof conn.close === "function") {
            conn.close();
        }
    } catch (error) {
        addDebugLog("DataConnection close failed: " + String(error));
    }

    return true;
}

function safeDestroyPeerInstance(peerInstance) {
    if (!peerInstance) {
        return false;
    }

    try {
        if (typeof peerInstance.destroy === "function") {
            peerInstance.destroy();
            return true;
        }
    } catch (error) {
        addDebugLog("Peer destroy failed: " + String(error));
    }

    return false;
}

function resetConnectionState() {
    clearConnectionAttemptTimeout();
    clearConnectionRetryTimer();
    connection = null;
    connectionTargetId = null;
    connectionRetryCount = 0;
    connectionRetryScheduled = false;
}

function isActiveConnectionTarget(id) {
    if (!id) {
        return false;
    }

    if (connectionTargetId === id) {
        return true;
    }

    return Boolean(connection && connection.peer === id && connection.open);
}

function isStaleConnection(conn, expectedPeerId) {
    if (!conn) {
        return true;
    }

    if (expectedPeerId && conn.peer && conn.peer !== expectedPeerId) {
        return true;
    }

    if (conn.peerConnection && conn.peerConnection.connectionState === "closed") {
        return true;
    }

    return false;
}

function scheduleConnectionRetry(id) {
    if (isManualDisconnect || !peer || !id) {
        return;
    }

    if (connectionRetryScheduled && connectionTargetId === id) {
        return;
    }

    if (connectionAttemptTimeout) {
        clearConnectionAttemptTimeout();
    }

    if (isActiveConnectionTarget(id) && (connectionRetryScheduled || connectionAttemptTimeout)) {
        return;
    }

    if (connectionRetryCount >= NORMAL_RETRY_LIMIT) {
        const failMessage =
            `Connection failed: ${id}. No STUN candidates were found and TURN is not configured, so direct connectivity is not possible. Please try another network or configure TURN.`;

        setConnectionStatus(
            failMessage,
            CONNECTION_STATES.failed
        );
        addDebugLog(
            "Retry limit reached: " + id + " (possible NAT/ICE restriction; TURN not configured)"
        );
        addSystemMessage(
            failMessage
        );
        return;
    }

    clearConnectionRetryTimer();
    const retryGeneration = ++connectionRetryGeneration;
    connectionRetryCount += 1;
    connectionTargetId = id;
    connectionRetryScheduled = true;

    const exponentialBackoffMs = 1000 * Math.min(8, connectionRetryCount) + 500 * (connectionRetryCount - 1);
    const delayMs = Math.min(exponentialBackoffMs, 12000);
    const retryLabel = connectionRetryCount >= 3 ?
        `Checking TURN / relay paths for school or office network restrictions (${connectionRetryCount}/${NORMAL_RETRY_LIMIT})...` :
        `Retrying connection (${connectionRetryCount}/${NORMAL_RETRY_LIMIT})...`;

    setConnectionStatus(
        retryLabel,
        CONNECTION_STATES.connecting
    );

    addDebugLog(
        "Retry scheduled: " + id + " (" + connectionRetryCount + "/" + NORMAL_RETRY_LIMIT + ") " + delayMs + "ms"
    );

    if (connection && connection.peerConnection) {
        applyNetworkFallbackStrategy(connection, connectionRetryCount).catch(error => {
            addDebugLog("Fallback decision failed: " + String(error));
        });
    }

    connectionRetryTimer = setTimeout(() => {
        if (retryGeneration !== connectionRetryGeneration) {
            return;
        }

        connectionRetryScheduled = false;

        if (!peer || isManualDisconnect || connectionTargetId !== id) {
            return;
        }

        connectToPeerId(id, true);
    }, delayMs);
}

function connectToPeerId(id, isRetry = false) {
    if (!peer || !id) {
        return;
    }

    if (isStaleConnection(connection, id)) {
        safeCloseConnectionChannel(connection);
        connection = null;
    }

    if (connection && connection.peer === id && (connection.open || connection.pending)) {
        setConnectionStatus(
            "A connection attempt is already in progress",
            CONNECTION_STATES.connecting
        );
        return;
    }

    if (connectionTargetId === id && connectionAttemptTimeout) {
        return;
    }

    connectionRetryScheduled = false;
    connectionTargetId = id;
    beginNormalConnectionAttempt(id, isRetry);

    const conn = peer.connect(id, {
        reliable: true
    });

    connection = conn;

    if (conn.open) {
        setConnectionStatus(
            "Connected",
            CONNECTION_STATES.connected
        );
        clearConnectionAttemptTimeout();
        connectionRetryCount = 0;
    }

    setupTurnFallback(conn);
    setupConnection(conn);
    registerConnectionHealthMonitor(conn);
}

function startConnectionAttemptTimeout(id) {
    clearConnectionAttemptTimeout();

    connectionAttemptTimeout = setTimeout(() => {
        if (!connection || !connection.open) {
            handleNormalConnectionFailure(id);
        }
    }, TURN_FALLBACK_TIMEOUT_MS);
}

function applyTurnFallback(conn) {
    if (!conn || !conn.peerConnection) {
        return false;
    }

    const pc = conn.peerConnection;

    if (!hasTurnCredentialsConfigured()) {
        addDebugLog("TURN is not configured, so the TURN switch was skipped");
        return false;
    }

    try {
        pc.setConfiguration({
            iceServers: getIceServers()
        });

        if (typeof pc.restartIce === "function") {
            pc.restartIce();
        }

        addDebugLog("TURN configuration applied and ICE restarted");
        setConnectionStatus(
            "Trying to switch via TURN...",
            CONNECTION_STATES.connecting
        );
        addSystemMessage(
            "Direct connectivity is unstable, so a TURN-based connection is being attempted."
        );
        return true;
    } catch (error) {
        addDebugLog("TURN switch failed: " + (error && error.message ? error.message : String(error)));
        return false;
    }
}

function setupTurnFallback(conn) {
    if (!conn || !conn.peerConnection) {
        return;
    }

    const pc = conn.peerConnection;

    const monitor = () => {
        if (shouldUseTurn(conn)) {
            addDebugLog(
                "TURN fallback was determined to be required"
            );
            applyNetworkFallbackStrategy(conn, connectionRetryCount + 1).catch(error => {
                addDebugLog("Fallback evaluation failed during state change: " + String(error));
            });
            applyTurnFallback(conn);
        }
    };

    pc.addEventListener("iceconnectionstatechange", monitor);
    pc.addEventListener("connectionstatechange", monitor);
    pc.addEventListener("icegatheringstatechange", monitor);
}

function disconnectPeerConnection() {
    isManualDisconnect = true;
    connectionRetryScheduled = false;
    clearConnectionAttemptTimeout();
    clearConnectionRetryTimer();

    safeCloseConnectionChannel(connection);
    safeDestroyPeerInstance(peer);

    peer = null;
    peerInitPromise = null;
    resetConnectionState();

    setConnectionStatus(
        "Disconnected",
        CONNECTION_STATES.disconnected
    );

    addSystemMessage(
        "Connection disconnected"
    );

    addDebugLog(
        "Manual disconnect"
    );
}

function markConnectionFailure(label, detail) {
    setConnectionStatus(label, CONNECTION_STATES.failed);
    addDebugLog(detail);
    addSystemMessage(label);
    showFailureAlert(label, detail);
}

function attemptConnectionRecovery(conn) {
    if (!conn || !conn.peerConnection || isManualDisconnect) {
        return false;
    }

    const pc = conn.peerConnection;
    const iceState = pc.iceConnectionState || "unknown";
    const connectionState = pc.connectionState || "unknown";
    const shouldRecover = ["failed", "disconnected", "closed"].includes(iceState) ||
        ["failed", "disconnected", "closed"].includes(connectionState);

    if (!shouldRecover) {
        return false;
    }

    try {
        if (typeof pc.setConfiguration === "function") {
            pc.setConfiguration({
                iceServers: getIceServers()
            });
        }

        if (typeof pc.restartIce === "function") {
            pc.restartIce();
        }

        setConnectionStatus(
            "The connection is unstable, so automatic recovery is being attempted...",
            CONNECTION_STATES.connecting
        );
        addDebugLog("Attempting automatic recovery: ice=" + iceState + ", connection=" + connectionState);
        return true;
    } catch (error) {
        addDebugLog("Automatic recovery failed: " + String(error));
        return false;
    }
}

async function attemptPeerRecovery(reason) {
    if (isManualDisconnect || peerRecoveryInProgress) {
        return false;
    }

    peerRecoveryInProgress = true;
    const restoreTargetId = connectionTargetId;
addDebugLog("Attempting automatic Peer recovery: " + String(reason));

    try {
        clearConnectionAttemptTimeout();
        clearConnectionRetryTimer();
        safeCloseConnectionChannel(connection);
        safeDestroyPeerInstance(peer);
    } catch (error) {
        addDebugLog("Peer destroy failed: " + String(error));
    }

    peer = null;
    peerInitPromise = null;
    connection = null;

    setConnectionStatus(
"Reinitializing Peer and retrying the connection...",
        CONNECTION_STATES.connecting
    );

    try {
        await startPeer();
        if (restoreTargetId) {
            setTimeout(() => {
                if (!isManualDisconnect && restoreTargetId) {
                    connectToPeerId(restoreTargetId, true);
                }
            }, 500);
        }
        return true;
    } catch (error) {
        addDebugLog("Peer reinitialization failed: " + String(error));
        return false;
    } finally {
        peerRecoveryInProgress = false;
    }
}

function registerConnectionHealthMonitor(conn) {
    if (!conn || !conn.peerConnection) {
        return;
    }

    const pc = conn.peerConnection;
    let staleSince = 0;

    const evaluate = () => {
        if (!pc || isManualDisconnect) {
            staleSince = 0;
            return;
        }

        const iceState = pc.iceConnectionState || "unknown";
        const connectionState = pc.connectionState || "unknown";
        const badState = ["failed", "disconnected", "closed"].includes(iceState) ||
            ["failed", "disconnected", "closed"].includes(connectionState);

        if (!badState) {
            staleSince = 0;
            return;
        }

        if (!staleSince) {
            staleSince = Date.now();
            return;
        }

        if (Date.now() - staleSince >= 5000) {
            if (attemptConnectionRecovery(conn)) {
                staleSince = Date.now();
                return;
            }

            showFailureAlert(
                "The connection may be broken. Please check reconnection or TURN configuration.",
                `ice=${iceState}, connection=${connectionState}, peer=${conn.peer || "unknown"}`
            );
            staleSince = Date.now();
        }
    };

    pc.addEventListener("iceconnectionstatechange", evaluate);
    pc.addEventListener("connectionstatechange", evaluate);
    pc.addEventListener("statechange", evaluate);
    evaluate();
}

if (cancelTransferButton) {
    cancelTransferButton.addEventListener(
        "click",
        () => {
            cancelCurrentTransfer();
        }
    );
}

window.addEventListener(
    "beforeunload",
    () => {
        if (peer) {
            peer.destroy();
        }
    }
);

// ========================================
// Startup flow
// ========================================

