// Copyright 2019 The Chromium Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// ========================================
// Debug utilities
// ========================================

const debugSnapshot = {
    peerStatus: "---",
    peerId: "---",
    remotePeer: "---",
    iceState: "---",
    connectionState: "---",
    stability: {
        overall: "0 / 100",
        ice: "0 / 100",
        route: "0 / 100"
    },
    candidates: {
        host: "Not available",
        srflx: "Not available",
        relay: "Not available",
        selected: "Uncertain",
        local: "Not available",
        remote: "Not available"
    },
    metrics: {
        rtt: "---",
        bytesSent: "---",
        bytesReceived: "---",
        packetsLost: "---",
        rawStats: "Waiting"
    }
};

const runtimeStats = {
    session: {
        startedAt: Date.now(),
        lastUpdatedAt: Date.now(),
        eventCount: 0,
        events: []
    },
    peer: {
        id: null,
        status: "idle",
        remotePeer: null,
        connectionTarget: null,
        peerjsReady: false
    },
    network: {
        iceState: null,
        connectionState: null,
        rtt: null,
        bytesSent: 0,
        bytesReceived: 0,
        packetsLost: 0,
        candidateTypes: [],
        turnConfigured: Boolean(typeof hasTurnCredentialsConfigured === "function" && hasTurnCredentialsConfigured())
    },
    transfers: {
        totalSentBytes: 0,
        totalReceivedBytes: 0,
        retryCount: 0,
        sendCount: 0,
        receiveCount: 0,
        activeTransfer: null,
        lastTransfer: null,
        lastTransferSize: 0,
        averageTransferSize: 0,
        history: []
    }
};

function recordRuntimeEvent(label, payload = {}) {
    const event = {
        label,
        at: Date.now(),
        payload: JSON.parse(JSON.stringify(payload || {}))
    };

    runtimeStats.session.events.push(event);
    runtimeStats.session.eventCount = runtimeStats.session.events.length;
    runtimeStats.session.lastUpdatedAt = event.at;

    if (runtimeStats.session.events.length > 200) {
        runtimeStats.session.events.shift();
    }

    return event;
}

function formatBytes(value) {
    const numeric = Number(value) || 0;
    if (!Number.isFinite(numeric) || numeric <= 0) {
        return "0 B";
    }

    const units = ["B", "KB", "MB", "GB", "TB"];
    let size = numeric;
    let unitIndex = 0;

    while (size >= 1024 && unitIndex < units.length - 1) {
        size /= 1024;
        unitIndex += 1;
    }

    const precision = size >= 10 || unitIndex === 0 ? 0 : 1;
    return `${size.toFixed(precision)} ${units[unitIndex]}`;
}

function updateTransferStatsDisplay() {
    const transfers = runtimeStats && runtimeStats.transfers ? runtimeStats.transfers : {
        totalSentBytes: 0,
        totalReceivedBytes: 0,
        sendCount: 0,
        receiveCount: 0,
        retryCount: 0,
        averageTransferSize: 0,
        lastTransfer: null,
        lastTransferSize: 0
    };

    const totalSent = Number(transfers.totalSentBytes) || 0;
    const totalReceived = Number(transfers.totalReceivedBytes) || 0;
    const lastTransfer = transfers.lastTransfer || "---";
    const avgSize = Number(transfers.averageTransferSize) || 0;
    const retryCount = Number(transfers.retryCount) || 0;

    if (debugTotalSent) {
        debugTotalSent.textContent = formatBytes(totalSent);
    }

    if (debugTotalReceived) {
        debugTotalReceived.textContent = formatBytes(totalReceived);
    }

    if (debugTransferCount) {
        const totalTransfers = Number(transfers.sendCount || 0) + Number(transfers.receiveCount || 0);
        debugTransferCount.textContent = String(totalTransfers);
    }

    if (debugFailedRetries) {
        debugFailedRetries.textContent = String(retryCount);
    }

    if (debugAverageTransferSize) {
        debugAverageTransferSize.textContent = formatBytes(avgSize);
    }

    if (debugLastTransfer) {
        debugLastTransfer.textContent = lastTransfer;
    }

    if (debugLastTransferSize) {
        debugLastTransferSize.textContent = formatBytes(Number(transfers.lastTransferSize) || 0);
    }

    if (debugSessionBytes) {
        debugSessionBytes.textContent = formatBytes(totalSent + totalReceived);
    }
}

function syncRuntimeStatsFromUi() {
    const peerId = myId && myId.textContent ? myId.textContent : null;
    const remotePeer = debugRemotePeer && debugRemotePeer.textContent ? debugRemotePeer.textContent : null;
    const peerStatus = debugPeerStatus && debugPeerStatus.textContent ? debugPeerStatus.textContent : "idle";
    const iceState = getCurrentIceState();
    const connectionState = getCurrentConnectionState();

    runtimeStats.peer.id = peerId;
    runtimeStats.peer.status = peerStatus;
    runtimeStats.peer.remotePeer = remotePeer;
    runtimeStats.peer.connectionTarget = connectionTargetId || null;
    runtimeStats.peer.peerjsReady = Boolean(peer && peer.open);

    runtimeStats.network.iceState = iceState;
    runtimeStats.network.connectionState = connectionState;
    runtimeStats.network.turnConfigured = Boolean(typeof hasTurnCredentialsConfigured === "function" && hasTurnCredentialsConfigured());

    updateTransferStatsDisplay();

    if (typeof window !== "undefined") {
        window.__p2pRuntimeStats = runtimeStats;
    }

    return runtimeStats;
}

const rtcStatsBuffer = [];
const RTC_STATS_BUFFER_LIMIT = 120;

function pushRtcStatsSnapshot(conn, stats) {
    if (!stats || typeof stats.forEach !== "function") {
        return;
    }

    const entries = [];
    stats.forEach(report => {
        const item = {
            id: report.id,
            type: report.type,
            timestamp: report.timestamp
        };

        Object.keys(report).forEach(key => {
            if (!["id", "type", "timestamp"].includes(key) && report[key] !== undefined) {
                item[key] = report[key];
            }
        });

        entries.push(item);
    });

    const summary = {
        timestamp: Date.now(),
        peer: conn && conn.peer ? conn.peer : null,
        localPeer: typeof myId !== "undefined" && myId && myId.textContent ? myId.textContent : null,
        stats: entries
    };

    rtcStatsBuffer.push(summary);
    if (rtcStatsBuffer.length > RTC_STATS_BUFFER_LIMIT) {
        rtcStatsBuffer.shift();
    }

    if (typeof window !== "undefined") {
        window.__rtcStatsBuffer = rtcStatsBuffer.slice();
        window.exportRtcStatsDump = function exportRtcStatsDump() {
            const blob = new Blob([
                JSON.stringify({
                    generatedAt: new Date().toISOString(),
                    entries: window.__rtcStatsBuffer || []
                }, null, 2)
            ], { type: "application/json" });

            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `rtcstats-debug-${Date.now()}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            return url;
        };
    }
}

function getCurrentPeerConnection() {
    if (typeof connection !== "undefined" && connection && connection.peerConnection) {
        return connection.peerConnection;
    }

    return null;
}

function resolvePcIceState(pc) {
    if (!pc) {
        return "new";
    }

    if (typeof pc.iceConnectionState === "string" && pc.iceConnectionState !== "new") {
        return pc.iceConnectionState;
    }

    if (typeof pc.connectionState === "string" && ["connected", "completed", "failed", "disconnected", "closed"].includes(pc.connectionState)) {
        return pc.connectionState;
    }

    if (typeof pc.iceGatheringState === "string") {
        if (pc.iceGatheringState === "gathering") {
            return "checking";
        }

        if (pc.iceGatheringState === "complete") {
            return "completed";
        }
    }

    return pc.iceConnectionState || "new";
}

function normalizeIceStateValue(value) {
    if (!value || typeof value !== "string") {
        return "new";
    }

    const normalized = value.toLowerCase();

    if (["connected", "completed"].includes(normalized)) {
        return "connected";
    }

    if (normalized === "checking" || normalized === "in-progress" || normalized === "waiting") {
        return "checking";
    }

    if (["failed", "disconnected", "closed"].includes(normalized)) {
        return normalized;
    }

    if (normalized === "connecting") {
        return "checking";
    }

    return "new";
}

function choosePreferredIceState(rawState, statsState) {
    const normalizedRaw = normalizeIceStateValue(rawState);
    const normalizedStats = normalizeIceStateValue(statsState);

    const confidence = {
        new: 0,
        checking: 2,
        connected: 4,
        completed: 4,
        failed: 1,
        disconnected: 1,
        closed: 0
    };

    if (confidence[normalizedStats] >= confidence[normalizedRaw]) {
        return normalizedStats;
    }

    return normalizedRaw;
}

function getSelectedTransportStats(report) {
    if (!report || typeof report !== "object") {
        return undefined;
    }

    const transportId = Object.keys(report).find(id => {
        const stats = report[id];
        return stats && stats.type === "transport" && stats.selectedCandidatePairId;
    });

    return transportId ? report[transportId] : undefined;
}

function getSelectedCandidatePairStats(report) {
    const transportStats = getSelectedTransportStats(report);

    if (!transportStats || !transportStats.selectedCandidatePairId) {
        return undefined;
    }

    return report[transportStats.selectedCandidatePairId];
}

async function deriveIceStateFromStats(pc) {
    if (!pc || typeof pc.getStats !== "function") {
        return resolvePcIceState(pc);
    }

    try {
        const stats = await pc.getStats();
        const reportMap = stats && typeof stats.get === "function" ? stats : new Map();
        const candidates = stats.values ? Array.from(stats.values()) : [];

        let preferredStatsState = null;

        const selectedTransport = getSelectedTransportStats(reportMap);
        const selectedPair = selectedTransport ? getSelectedCandidatePairStats(reportMap) : undefined;

        if (selectedPair && (selectedPair.state === "succeeded" || selectedPair.selected === true)) {
            preferredStatsState = "connected";
        } else if (selectedPair && (selectedPair.state === "in-progress" || selectedPair.state === "waiting")) {
            preferredStatsState = "checking";
        } else {
            for (const report of candidates) {
                if (report.type === "candidate-pair") {
                    if (report.state === "succeeded" || report.selected === true) {
                        preferredStatsState = "connected";
                        break;
                    }

                    if (report.state === "in-progress" || report.state === "waiting") {
                        preferredStatsState = "checking";
                        break;
                    }
                }
            }
        }

        if (preferredStatsState) {
            const rawState = resolvePcIceState(pc);
            return choosePreferredIceState(rawState, preferredStatsState);
        }

        if (stats && typeof stats.get === "function" && selectedTransport && selectedTransport.selectedCandidatePairId) {
            const transportPair = stats.get(selectedTransport.selectedCandidatePairId);
            if (transportPair && (transportPair.state === "succeeded" || transportPair.selected === true)) {
                const rawState = resolvePcIceState(pc);
                return choosePreferredIceState(rawState, "connected");
            }
        }
    } catch (error) {
        console.warn("ICE getStats判定失敗:", error);
    }

    return resolvePcIceState(pc);
}

function getCurrentIceState() {
    const pc = getCurrentPeerConnection();
    return resolvePcIceState(pc);
}

function getCurrentConnectionState() {
    const pc = getCurrentPeerConnection();

    if (!pc || typeof pc.connectionState !== "string") {
        return "idle";
    }

    return pc.connectionState;
}

function syncDebugSnapshot() {
    debugSnapshot.peerStatus = debugPeerStatus ? debugPeerStatus.textContent : "---";
    debugSnapshot.peerId = debugPeerId ? debugPeerId.textContent : "---";
    debugSnapshot.remotePeer = debugRemotePeer ? debugRemotePeer.textContent : "---";
    debugSnapshot.iceState = debugIceState ? debugIceState.textContent : getCurrentIceState();
    debugSnapshot.connectionState = debugConnectionState ? debugConnectionState.textContent : getCurrentConnectionState();
    debugSnapshot.stability.overall = debugOverallStability ? debugOverallStability.textContent : "0 / 100";
    debugSnapshot.stability.ice = debugIceStability ? debugIceStability.textContent : "0 / 100";
    debugSnapshot.stability.route = debugRouteStability ? debugRouteStability.textContent : "0 / 100";
    debugSnapshot.candidates.host = debugHost ? debugHost.textContent : "未取得";
    debugSnapshot.candidates.srflx = debugSrflx ? debugSrflx.textContent : "未取得";
    debugSnapshot.candidates.relay = debugRelay ? debugRelay.textContent : "未取得";
    debugSnapshot.candidates.selected = debugSelectedRoute ? debugSelectedRoute.textContent : "未確定";
    debugSnapshot.candidates.local = debugLocalCandidate ? debugLocalCandidate.textContent : "未取得";
    debugSnapshot.candidates.remote = debugRemoteCandidate ? debugRemoteCandidate.textContent : "未取得";
    debugSnapshot.metrics.rtt = debugRtt ? debugRtt.textContent : "---";
    debugSnapshot.metrics.bytesSent = debugBytesSent ? debugBytesSent.textContent : "---";
    debugSnapshot.metrics.bytesReceived = debugBytesReceived ? debugBytesReceived.textContent : "---";
    debugSnapshot.metrics.packetsLost = debugPacketsLost ? debugPacketsLost.textContent : "---";
    debugSnapshot.metrics.rawStats = debugRawStats ? debugRawStats.textContent : "待機中";

    if (typeof window !== "undefined") {
        window.__p2pDebugState = JSON.parse(JSON.stringify(debugSnapshot));
        window.__p2pDebug = {
            getStats: function getStats() {
                return JSON.parse(JSON.stringify(runtimeStats));
            },
            getSnapshot: function getSnapshot() {
                return JSON.parse(JSON.stringify(window.__p2pDebugState || debugSnapshot));
            },
            pushEvent: function pushEvent(label, payload) {
                return recordRuntimeEvent(label, payload || {});
            },
            updatePeer: function updatePeer(partial) {
                Object.assign(runtimeStats.peer, partial || {});
                return JSON.parse(JSON.stringify(runtimeStats.peer));
            },
            updateNetwork: function updateNetwork(partial) {
                Object.assign(runtimeStats.network, partial || {});
                return JSON.parse(JSON.stringify(runtimeStats.network));
            },
            updateTransfer: function updateTransfer(partial) {
                Object.assign(runtimeStats.transfers, partial || {});
                return JSON.parse(JSON.stringify(runtimeStats.transfers));
            },
            stats: runtimeStats,
            snapshot: debugSnapshot
        };
        window.getDebugSnapshot = function getDebugSnapshot() {
            return JSON.parse(JSON.stringify(window.__p2pDebugState));
        };
        window.getIceState = function getIceState() {
            return getCurrentIceState();
        };
        window.getConnectionState = function getConnectionState() {
            return getCurrentConnectionState();
        };
    }

    syncRuntimeStatsFromUi();
    return JSON.parse(JSON.stringify(debugSnapshot));
}

// ========================================
// Internal log
// ========================================

function addDebugLog(text) {

    if (!debugLog) {
        return;
    }

    const time =
        new Date().toLocaleTimeString();

    debugLog.textContent +=
        `[${time}] ${text}\n`;

    debugLog.scrollTop =
        debugLog.scrollHeight;
}

// ========================================
// Debug rendering
// ========================================

function formatStateLabel(value, mapping) {

    if (!value) {
        return "---";
    }

    if (mapping[value]) {
        return mapping[value];
    }

    return String(value);
}

function formatCandidateType(value) {

    const mapping = {
        host: "Host",
        srflx: "STUN",
        relay: "TURN",
        prflx: "Prflx",
        unknown: "Unknown"
    };

    return formatStateLabel(value, mapping);
}

function updateDebugPeerStatus(text) {

    debugPeerStatus.textContent = text || "---";
    syncRuntimeStatsFromUi();
    syncDebugSnapshot();
}

function updateDebugPeerId(id) {

    debugPeerId.textContent =
        id || "---";
    syncRuntimeStatsFromUi();
    syncDebugSnapshot();
}

function updateDebugRemotePeer(id) {

    debugRemotePeer.textContent =
        id || "---";
    syncRuntimeStatsFromUi();
    syncDebugSnapshot();
}

function updateDebugIceState(state) {

    const mapping = {
        new: "Not started",
        checking: "Checking",
        connected: "Connected",
        completed: "Completed",
        failed: "Failed",
        disconnected: "Disconnected",
        closed: "Closed"
    };

    const resolvedState = typeof state === "string" ? state : getCurrentIceState();
    const rawState = resolvePcIceState(getCurrentPeerConnection());
    const finalState = choosePreferredIceState(rawState, resolvedState);

    debugIceState.textContent =
        formatStateLabel(finalState, mapping);
    syncDebugSnapshot();
}

function updateDebugConnectionState(state) {

    const mapping = {
        new: "Not started",
        connecting: "Connecting",
        connected: "Connected",
        failed: "Failed",
        disconnected: "Disconnected",
        closed: "Closed"
    };

    const resolvedState = typeof state === "string" ? state : getCurrentConnectionState();

    debugConnectionState.textContent =
        formatStateLabel(resolvedState, mapping);
    syncRuntimeStatsFromUi();
    syncDebugSnapshot();
}

function updateDebugSelectedRoute(text) {
    if (!debugSelectedRoute) {
        return;
    }

    debugSelectedRoute.textContent = text || "---";
    syncDebugSnapshot();
}

function updateDebugDetailToggle() {
    if (!debugDetailToggle || !debugDetailPanel) {
        return;
    }

    debugDetailToggle.textContent =
        debugDetailPanel.hidden ? "Show details" : "Hide details";
}

function initializeDebugDefaults() {
    updateDebugPeerStatus("Not connected");
    updateDebugPeerId("Not set");
    updateDebugRemotePeer("Not set");
    updateDebugIceState(getCurrentIceState());
    updateDebugConnectionState(getCurrentConnectionState());
    updateDebugSelectedRoute("Uncertain");

    if (debugHost) {
        debugHost.textContent = "Not available";
    }
    if (debugSrflx) {
        debugSrflx.textContent = "Not available";
    }
    if (debugRelay) {
        debugRelay.textContent = "Not available";
    }
    if (debugLocalCandidate) {
        debugLocalCandidate.textContent = "Not available";
    }
    if (debugRemoteCandidate) {
        debugRemoteCandidate.textContent = "Not available";
    }
    if (debugOverallStability) {
        debugOverallStability.textContent = "0 / 100";
    }
    if (debugIceStability) {
        debugIceStability.textContent = "0 / 100";
    }
    if (debugRouteStability) {
        debugRouteStability.textContent = "0 / 100";
    }
    if (debugTotalSent) {
        debugTotalSent.textContent = "0 B";
    }
    if (debugTotalReceived) {
        debugTotalReceived.textContent = "0 B";
    }
    if (debugTransferCount) {
        debugTransferCount.textContent = "0";
    }
    if (debugFailedRetries) {
        debugFailedRetries.textContent = "0";
    }
    if (debugAverageTransferSize) {
        debugAverageTransferSize.textContent = "0 B";
    }
    if (debugLastTransfer) {
        debugLastTransfer.textContent = "---";
    }
    if (debugLastTransferSize) {
        debugLastTransferSize.textContent = "0 B";
    }
    if (debugSessionBytes) {
        debugSessionBytes.textContent = "0 B";
    }
    if (debugRtt) {
        debugRtt.textContent = "---";
    }
    if (debugBytesSent) {
        debugBytesSent.textContent = "---";
    }
    if (debugBytesReceived) {
        debugBytesReceived.textContent = "---";
    }
    if (debugPacketsLost) {
        debugPacketsLost.textContent = "---";
    }
    if (debugRawStats) {
        debugRawStats.textContent = "Waiting";
    }

    syncDebugSnapshot();
}

function bindDebugTestControls() {
    const peerButton = document.getElementById("debug-force-peer-failure");
    const iceButton = document.getElementById("debug-force-ice-failure");
    const dataButton = document.getElementById("debug-force-data-failure");
    const corruptionButton = document.getElementById("debug-force-transfer-corruption");
    const transferFailureButton = document.getElementById("debug-force-transfer-failure");
    const clearButton = document.getElementById("debug-clear-test-failure");

    if (peerButton) {
        peerButton.addEventListener("click", () => {
            if (typeof window.forceConnectionFailure === "function") {
                window.forceConnectionFailure("peer");
                addDebugLog("Test: Peer connection destroyed");
            }
        });
    }

    if (iceButton) {
        iceButton.addEventListener("click", () => {
            if (typeof window.forceConnectionFailure === "function") {
                window.forceConnectionFailure("ice");
                addDebugLog("Test: ICE connection destroyed");
            }
        });
    }

    if (dataButton) {
        dataButton.addEventListener("click", () => {
            if (typeof window.forceConnectionFailure === "function") {
                window.forceConnectionFailure("data");
                addDebugLog("Test: DataChannel destroyed");
            }
        });
    }

    if (corruptionButton) {
        corruptionButton.addEventListener("click", () => {
            if (typeof window.forceTransferCorruption === "function") {
                window.forceTransferCorruption(true);
                addDebugLog("Test: Transfer corruption enabled");
            }
        });
    }

    if (transferFailureButton) {
        transferFailureButton.addEventListener("click", () => {
            if (typeof window.forceTransferFailure === "function") {
                window.forceTransferFailure(true);
                addDebugLog("Test: Send failure enabled");
            }
        });
    }

    if (clearButton) {
        clearButton.addEventListener("click", () => {
            if (typeof window.disableFailureTest === "function") {
                window.disableFailureTest();
                addDebugLog("Test: Failure mode disabled");
            }
        });
    }
}

function getFirstNumericValue(report, keys) {
    if (!report) {
        return null;
    }

    for (const key of keys) {
        const value = report[key];

        if (
            typeof value === "number" &&
            Number.isFinite(value)
        ) {
            return value;
        }
    }

    return null;
}

function getFirstStringValue(report, keys) {
    if (!report) {
        return null;
    }

    for (const key of keys) {
        const value = report[key];

        if (typeof value === "string" && value.trim()) {
            return value.trim();
        }
    }

    return null;
}

function formatStatValue(value, suffix = "") {
    if (value === null || value === undefined || Number.isNaN(value)) {
        return "---";
    }

    return `${value}${suffix}`;
}

function formatStabilityScore(score) {
    const value = Number.isFinite(score) ? score : 0;
    const clamped = Math.max(0, Math.min(100, value));
    return `${Math.round(clamped)} / 100`;
}

function updateDebugStabilityScores(overall, ice, route) {
    if (debugOverallStability) {
        debugOverallStability.textContent = formatStabilityScore(overall);
    }

    if (debugIceStability) {
        debugIceStability.textContent = formatStabilityScore(ice);
    }

    if (debugRouteStability) {
        debugRouteStability.textContent = formatStabilityScore(route);
    }

    syncDebugSnapshot();
}

// ========================================
// Debug panel
// ========================================

debugToggle.addEventListener(
    "click",
    () => {

        debugPanel.hidden = false;

    }
);

debugClose.addEventListener(
    "click",
    () => {

        debugPanel.hidden = true;

    }
);

debugDetailToggle.addEventListener(
    "click",
    () => {

        if (!debugDetailPanel) {
            return;
        }

        debugDetailPanel.hidden = !debugDetailPanel.hidden;
        updateDebugDetailToggle();

    }
);

bindDebugTestControls();
updateDebugDetailToggle();
initializeDebugDefaults();

// ========================================
// WebRTC debugging
// ========================================

async function updateWebRTCStats(conn) {

    try {

        if (
            !conn ||
            !conn.peerConnection
        ) {

            addDebugLog(
                "Unable to get peerConnection"
            );

            return;

        }

        const pc =
            conn.peerConnection;

        updateDebugIceState(
            resolvePcIceState(pc)
        );

        updateDebugConnectionState(
            pc.connectionState || "idle"
        );

        addDebugLog(
            "ICE: " +
            pc.iceConnectionState
        );

        addDebugLog(
            "Connection: " +
            pc.connectionState
        );

        // ========================================
        // Events
        // ========================================

        if (!pc._debugListenersAdded) {

            pc.addEventListener(
                "iceconnectionstatechange",
                () => {

                    updateDebugIceState(
                        resolvePcIceState(pc)
                    );

                    addDebugLog(
                        "ICE state changed: " +
                        resolvePcIceState(pc)
                    );

                    updateWebRTCStats(conn);

                }
            );

            pc.addEventListener(
                "connectionstatechange",
                () => {

                    updateDebugConnectionState(
                        pc.connectionState || "idle"
                    );
                    updateDebugIceState(resolvePcIceState(pc));

                    addDebugLog(
                        "Connection state changed: " +
                        (pc.connectionState || "idle")
                    );

                }
            );

            pc.addEventListener(
                "icegatheringstatechange",
                () => {
                    updateDebugIceState(resolvePcIceState(pc));
                    addDebugLog(
                        "ICE gathering state changed: " +
                        (pc.iceGatheringState || "unknown")
                    );
                }
            );

            pc._debugListenersAdded = true;

        }

        // ========================================
        // Stats
        // ========================================

        const stats =
            await pc.getStats();

        pushRtcStatsSnapshot(conn, stats);

        const derivedIceState = await deriveIceStateFromStats(pc);
        if (derivedIceState !== resolvePcIceState(pc) || derivedIceState !== (debugIceState ? debugIceState.textContent : "")) {
            updateDebugIceState(derivedIceState);
        }

        let hasHost = false;
        let hasSrflx = false;
        let hasRelay = false;

        const candidates = new Map();
        const candidatePairs = [];

        let selectedPair = null;
        let iceScore = 0;
        let routeScore = 0;
        let overallScore = 0;
        let rttValue = null;
        let bytesSentValue = null;
        let bytesReceivedValue = null;
        let packetsLostValue = null;
        let routeStateLabel = "Uncertain";

        stats.forEach(
            report => {

                if (
                    report.type === "local-candidate" ||
                    report.type === "remote-candidate"
                ) {

                    candidates.set(
                        report.id,
                        report
                    );

                    const candidateType =
                        getFirstStringValue(report, [
                            "candidateType",
                            "type"
                        ]);

                    if (
                        report.type ===
                        "local-candidate"
                    ) {

                        if (
                            candidateType ===
                            "host"
                        ) {
                            hasHost = true;
                        }

                        if (
                            candidateType ===
                            "srflx"
                        ) {
                            hasSrflx = true;
                        }

                        if (
                            candidateType ===
                            "relay"
                        ) {
                            hasRelay = true;
                        }

                    }

                }

                if (
                    report.type ===
                    "candidate-pair"
                ) {

                    candidatePairs.push(report);

                }

            }
        );

        debugHost.textContent =
            hasHost ? "Yes" : "No";

        debugSrflx.textContent =
            hasSrflx ? "Yes" : "No";

        debugRelay.textContent =
            hasRelay ? "Yes" : "No";

        if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
            iceScore = 85;
        } else if (pc.iceConnectionState === "checking") {
            iceScore = 55;
        } else if (pc.iceConnectionState === "failed") {
            iceScore = 15;
        } else if (pc.iceConnectionState === "disconnected") {
            iceScore = 30;
        } else {
            iceScore = 40;
        }

        if (hasRelay) {
            routeScore = 55;
            routeStateLabel = "Via TURN";
        } else if (hasSrflx) {
            routeScore = 75;
            routeStateLabel = "Via STUN";
        } else if (hasHost) {
            routeScore = 90;
            routeStateLabel = "Via Host";
        } else {
            routeScore = 35;
            routeStateLabel = "Candidates not determined";
        }

        overallScore = Math.round((iceScore * 0.7) + (routeScore * 0.3));
        updateDebugStabilityScores(overallScore, iceScore, routeScore);

        // ========================================
        // Selected candidate pair
        // ========================================

        stats.forEach(
            report => {

                if (
                    report.type === "transport" &&
                    report.selectedCandidatePairId
                ) {

                    const pair =
                        stats.get(
                            report.selectedCandidatePairId
                        );

                    if (pair) {
                        selectedPair = pair;
                    }

                }

            }
        );

        if (!selectedPair) {

            for (
                const pair of candidatePairs
            ) {

                if (
                    pair.state === "succeeded"
                ) {

                    selectedPair = pair;
                    break;

                }

            }

        }

        // ========================================
        // Route display
        // ========================================

        if (selectedPair) {

            const localCandidate =
                candidates.get(
                    selectedPair.localCandidateId
                );

            const remoteCandidate =
                candidates.get(
                    selectedPair.remoteCandidateId
                );

            const localType =
                formatCandidateType(
                    localCandidate?.candidateType
                );

            const remoteType =
                formatCandidateType(
                    remoteCandidate?.candidateType
                );

            debugLocalCandidate.textContent =
                localType;

            debugRemoteCandidate.textContent =
                remoteType;

            const routeSummary =
                localType === remoteType ?
                    localType :
                    `${localType} → ${remoteType}`;

            if (localType === "TURN" || remoteType === "TURN") {
                routeScore = 55;
                routeStateLabel = "Via TURN";
            } else if (localType === "STUN" || remoteType === "STUN") {
                routeScore = 75;
                routeStateLabel = "Via STUN";
            } else {
                routeScore = 90;
                routeStateLabel = "Via Host";
            }

            overallScore = Math.round((iceScore * 0.7) + (routeScore * 0.3));
            updateDebugStabilityScores(overallScore, iceScore, routeScore);
            updateDebugSelectedRoute(routeSummary || routeStateLabel);

            addDebugLog(
                "Selected Candidate Pair"
            );

            addDebugLog(
                "Local: " + localType
            );

            addDebugLog(
                "Remote: " + remoteType
            );

            addDebugLog(
                "Pair state: " +
                selectedPair.state
            );

        } else {

            updateDebugSelectedRoute(routeStateLabel);
            addDebugLog(
                "Selected Candidate Pair could not be obtained. STUN or route candidates have not been found yet."
            );

        }

        // ========================================
        // Detailed metrics
        // ========================================

        let candidatePairStats = null;

        stats.forEach(
            report => {

                if (
                    report.type === "candidate-pair" &&
                    (
                        report.state === "succeeded" ||
                        report.state === "selected" ||
                        report.selected === true
                    )
                ) {
                    candidatePairStats = report;
                }

                const transportRtt =
                    getFirstNumericValue(report, [
                        "currentRoundTripTime",
                        "roundTripTime",
                        "roundTripTimeMs",
                        "averageRoundTripTime",
                        "rtt"
                    ]);

                if (
                    transportRtt !== null &&
                    (report.type === "transport" || report.type === "candidate-pair")
                ) {
                    rttValue = transportRtt;
                }

                const bytesSent =
                    getFirstNumericValue(report, [
                        "bytesSent",
                        "totalBytesSent"
                    ]);

                if (
                    bytesSent !== null &&
                    report.type === "outbound-rtp"
                ) {
                    bytesSentValue = bytesSent;
                }

                const bytesReceived =
                    getFirstNumericValue(report, [
                        "bytesReceived",
                        "totalBytesReceived"
                    ]);

                if (
                    bytesReceived !== null &&
                    report.type === "inbound-rtp"
                ) {
                    bytesReceivedValue = bytesReceived;
                }

                const packetsLost =
                    getFirstNumericValue(report, [
                        "packetsLost",
                        "totalPacketsLost",
                        "packetsLostRate"
                    ]);

                if (
                    packetsLost !== null &&
                    report.type === "inbound-rtp"
                ) {
                    packetsLostValue = packetsLost;
                }

            }
        );

        runtimeStats.network.rtt = rttValue !== null ? rttValue : runtimeStats.network.rtt;
        runtimeStats.network.bytesSent = bytesSentValue !== null ? bytesSentValue : runtimeStats.network.bytesSent;
        runtimeStats.network.bytesReceived = bytesReceivedValue !== null ? bytesReceivedValue : runtimeStats.network.bytesReceived;
        runtimeStats.network.packetsLost = packetsLostValue !== null ? packetsLostValue : runtimeStats.network.packetsLost;

        if (debugRtt) {
            debugRtt.textContent =
                rttValue !== null ? `${(rttValue * 1000).toFixed(0)} ms` : "---";
        }

        if (debugBytesSent) {
            debugBytesSent.textContent =
                bytesSentValue !== null ? `${bytesSentValue} bytes` : "---";
        }

        if (debugBytesReceived) {
            debugBytesReceived.textContent =
                bytesReceivedValue !== null ? `${bytesReceivedValue} bytes` : "---";
        }

        if (debugPacketsLost) {
            debugPacketsLost.textContent =
                packetsLostValue !== null ? `${packetsLostValue} packets` : "---";
        }

        updateTransferStatsDisplay();

        if (debugRawStats) {
            const rawEntries = [];
            stats.forEach(report => {
                const item = {
                    id: report.id,
                    type: report.type,
                    timestamp: report.timestamp
                };

                Object.keys(report).forEach(key => {
                    if (
                        !["id", "type", "timestamp"].includes(key) &&
                        report[key] !== undefined
                    ) {
                        item[key] = report[key];
                    }
                });

                rawEntries.push(item);
            });

            const recentSummary = rtcStatsBuffer.length ? rtcStatsBuffer[rtcStatsBuffer.length - 1] : null;
            const displayData = recentSummary ? recentSummary.stats : rawEntries;
            debugRawStats.textContent = JSON.stringify(displayData, null, 2).slice(0, 2000);
        }

        const statTypes = new Set();

        stats.forEach(
            report => {

                statTypes.add(
                    report.type
                );

            }
        );

        addDebugLog(
            "Stats type: " +
            [...statTypes].join(", ")
        );

    } catch (error) {

        console.error(
            "WebRTC state retrieval error:",
            error
        );

        addDebugLog(
            "WebRTC Stats ERROR: " +
            error.message
        );

    }

}