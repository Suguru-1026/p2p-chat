// ========================================
// PeerJS initialization and lifecycle
// ========================================

startPeer();

async function startPeer() {

    if (peer) {
        return peer;
    }

    if (peerInitPromise) {
        return peerInitPromise;
    }

    peerInitPromise = (async () => {

        try {

            isManualDisconnect = false;

            updateDebugPeerStatus(
                "Loading PeerJS"
            );

            addDebugLog(
                "Starting PeerJS load"
            );

            setConnectionStatus(
                "Loading PeerJS...",
                CONNECTION_STATES.connecting
            );

            const peerjs =
                await import(
                    "https://esm.sh/peerjs"
                );

            const Peer =
                peerjs.Peer;

            addDebugLog(
                "PeerJS loaded successfully"
            );

            status.textContent =
                "Connecting to PeerServer...";

            peer =
                new Peer({
                    debug: 0,
                    config: {
                        iceServers: getIceServers()
                    }
                });

            addDebugLog("Peer instance created successfully");

            updateDebugPeerStatus(
                "Connecting"
            );

            addDebugLog(
                "Peer created"
            );

            // ========================================
            // Peer ID
            // ========================================

            peer.on(
                "open",
                id => {

                    console.log(
                        "My Peer ID:",
                        id
                    );

                    myId.textContent =
                        id;

                    updateDebugPeerId(id);

                    updateDebugPeerStatus(
                        "Connected"
                    );

                    setConnectionStatus(
                        "Connected to PeerServer",
                        CONNECTION_STATES.connected
                    );

                    addDebugLog(
                        "Peer ID acquired successfully: " + id
                    );

                }
            );

            // ========================================
            // Incoming connection
            // ========================================

            peer.on(
                "connection",
                conn => {

                    console.log(
                        "Incoming connection request:",
                        conn.peer
                    );

                    addDebugLog(
                        "Incoming connection request: " +
                        conn.peer
                    );

                    connection =
                        conn;

                    clearConnectionAttemptTimeout();

                    updateDebugRemotePeer(
                        conn.peer
                    );

                    setupTurnFallback(conn);
                    setupConnection(conn);
                    registerConnectionHealthMonitor(conn);

                }
            );

            // ========================================
            // Peer error
            // ========================================

            peer.on(
                "error",
                error => {

                    console.error(
                        "PeerJS Error:",
                        error
                    );

                    updateDebugPeerStatus(
                        "Error"
                    );

                    const peerErrorType =
                        error && error.type ? String(error.type) : "unknown";
                    const recoveryReason = "PeerJS ERROR: " + peerErrorType;

                    markConnectionFailure(
                        "PeerJS error: " + peerErrorType,
                        recoveryReason
                    );

                    if (!isManualDisconnect && !peerRecoveryInProgress) {
                        attemptPeerRecovery(recoveryReason).then(result => {
                            if (!result) {
                                showFailureAlert(
                                    "The PeerJS connection is broken. Please reload and try again.",
                                    recoveryReason
                                );
                            }
                        }).catch(error => {
                            addDebugLog("Peer automatic recovery failed: " + String(error));
                            showFailureAlert(
                                "The PeerJS connection is broken. Please reload and try again.",
                                recoveryReason
                            );
                        });
                    }

                }
            );

            // ========================================
            // Peer disconnect
            // ========================================

            peer.on(
                "disconnected",
                () => {

                    updateDebugPeerStatus(
                        "Disconnected"
                    );

                    setConnectionStatus(
                        "Disconnected from PeerServer",
                        CONNECTION_STATES.disconnected
                    );

                    addDebugLog(
                        "Disconnected from PeerServer"
                    );

                    addSystemMessage(
                        "The connection to PeerServer was lost. Please try reconnecting."
                    );

                    if (!isManualDisconnect && connectionTargetId) {
                        scheduleConnectionRetry(connectionTargetId);
                    }

                }
            );

            // ========================================
            // Peer close
            // ========================================

            peer.on(
                "close",
                () => {

                    updateDebugPeerStatus(
                        "Closed"
                    );

                    setConnectionStatus(
                        "Peer connection closed",
                        CONNECTION_STATES.disconnected
                    );

                    addDebugLog(
                        "Peer closed"
                    );

                    peerInitPromise = null;
                    connectionRetryScheduled = false;

                    if (!isManualDisconnect && connectionTargetId) {
                        scheduleConnectionRetry(connectionTargetId);
                    }

                    peer = null;
                    resetConnectionState();

                }
            );

            return peer;

        } catch (error) {

            console.error(
                "PeerJS load error:",
                error
            );

            myId.textContent =
                "Error";

            updateDebugPeerStatus(
                "Load failed"
            );

            setConnectionStatus(
                "PeerJS failed to load",
                CONNECTION_STATES.failed
            );

            addDebugLog(
                "PeerJS load failed"
            );

            addSystemMessage(
                "PeerJS failed to load"
            );

            peer = null;
            peerInitPromise = null;

            throw error;

        }

    })();

    try {
        return await peerInitPromise;
    } finally {
        peerInitPromise = null;
    }

}

// ========================================
// Connect to peer
// ========================================

connectButton.addEventListener(
    "click",
    async () => {

        if (!peer) {
            setConnectionStatus(
                "Reinitializing PeerJS...",
                CONNECTION_STATES.connecting
            );

            try {
                await startPeer();
            } catch (error) {
                addDebugLog(
                    "Peer reinitialization failed: " + String(error)
                );
                return;
            }
        }

        const id =
            peerIdInput.value.trim();

        if (!id) {

            setConnectionStatus(
                "Please enter the other peer's ID",
                CONNECTION_STATES.failed
            );

            return;

        }

        isManualDisconnect = false;
        clearConnectionRetryTimer();
        clearConnectionAttemptTimeout();
        connectionRetryScheduled = false;
        connectionTargetId = id;

        connectToPeerId(id, false);

    }
);

reconnectButton.addEventListener(
    "click",
    async () => {

        const id =
            peerIdInput.value.trim();

        if (!id) {
            setConnectionStatus(
                "Please enter the other peer's ID",
                CONNECTION_STATES.failed
            );
            return;
        }

        isManualDisconnect = false;
        connectionRetryCount = 0;
        connectionRetryScheduled = false;
        clearConnectionRetryTimer();
        clearConnectionAttemptTimeout();

        if (!peer) {
            try {
                await startPeer();
            } catch (error) {
                addDebugLog(
                    "Reconnect preparation failed: " + String(error)
                );
                return;
            }
        }

        connectionTargetId = id;
        connectToPeerId(id, false);

    }
);

disconnectButton.addEventListener(
    "click",
    () => {
        disconnectPeerConnection();
    }
);