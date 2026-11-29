const incomingFileChunks = new Map();
const outgoingTransferState = new Map();

if (typeof window !== "undefined") {
    window.forceTransferCorruption = window.forceTransferCorruption || function(enabled = true) {
        if (typeof globalThis !== "undefined") {
            globalThis.__FORCE_TRANSFER_CORRUPTION__ = Boolean(enabled);
        }
        if (typeof addSystemMessage === "function") {
            addSystemMessage(enabled ? "Test: Corruption will be injected into the next file transfer" : "Test: Corruption injection cleared");
        }
        return Boolean(enabled);
    };

    window.forceTransferFailure = window.forceTransferFailure || function(enabled = true) {
        if (typeof globalThis !== "undefined") {
            globalThis.__FORCE_TRANSFER_FAILURE__ = Boolean(enabled);
        }
        if (typeof addSystemMessage === "function") {
            addSystemMessage(enabled ? "Test: The next send will be forced to fail" : "Test: Forced send failure cleared");
        }
        return Boolean(enabled);
    };
}

function updateTransferProgress(label, percent) {
    if (!transferProgress) {
        return;
    }

    transferProgress.hidden = false;
    transferProgressLabel.textContent = label;
    transferProgressText.textContent = `${Math.max(0, Math.min(100, percent))}%`;
    transferProgressFill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
}

function hideTransferProgress() {
    if (!transferProgress) {
        return;
    }

    transferProgress.hidden = true;
    transferProgressFill.style.width = "0%";
    transferProgressText.textContent = "0%";
}

async function buildChunkPayload(file, fileHash, transferId, chunkIndex, totalChunks) {
    const start = chunkIndex * FILE_CHUNK_SIZE;
    const end = Math.min(start + FILE_CHUNK_SIZE, file.size);
    const chunk = file.slice(start, end);
    const chunkBuffer = await chunk.arrayBuffer();
    const chunkHash = await computeSha256(chunkBuffer);

    return buildProtocolEnvelope(
        "file-chunk",
        {
            data: chunkBuffer,
            name: file.name,
            mime: file.type || "application/octet-stream",
            size: file.size,
            fileHash,
            chunkHash,
            transferId,
            chunkIndex,
            totalChunks
        },
        {
            transferId,
            chunkIndex,
            totalChunks,
            name: file.name,
            mime: file.type || "application/octet-stream",
            size: file.size,
            fileHash,
            chunkHash
        }
    );
}

function cleanupTransferState(transferId) {
    if (transferId && outgoingTransferState.has(transferId)) {
        const transferState = outgoingTransferState.get(transferId);

        if (transferState && transferState.retryTimers) {
            transferState.retryTimers.forEach(timer => clearTimeout(timer));
        }

        outgoingTransferState.delete(transferId);
    }

    if (transferId) {
        incomingFileChunks.delete(transferId);
    }
}

async function sendFileInChunks(file, connection) {
    cancelTransferRequested = false;
    transferCancelReason = null;
    setCancelTransferButtonVisible(true);

    if (typeof window !== "undefined" && window.__p2pDebug) {
        window.__p2pDebug.updateTransfer({
            activeTransfer: file.name,
            lastTransfer: file.name
        });
    }

    if (file.size > 5 * 1024 * 1024) {
        addSystemMessage("Large file detected. Sending in chunks...");
    }

    const totalChunks = Math.ceil(file.size / FILE_CHUNK_SIZE);
    const fileHash = await computeSha256(await file.arrayBuffer());
    const transferId = `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const transferState = {
        file,
        fileHash,
        totalChunks,
        ackedChunks: new Set(),
        pendingChunks: new Set(),
        retryTimers: new Map()
    };

    outgoingTransferState.set(transferId, transferState);
    updateTransferProgress("Sending", 0);

    try {
        for (let index = 0; index < totalChunks; index++) {
            if (cancelTransferRequested) {
                throw new Error("transfer-cancelled");
            }

            const payload = await buildChunkPayload(file, fileHash, transferId, index, totalChunks);

            if (typeof globalThis !== "undefined" && globalThis.__FORCE_TRANSFER_CORRUPTION__) {
                const chunkBuffer = payload.payload.data;
                const corruptedData = new Uint8Array(chunkBuffer.byteLength + 1);
                const original = new Uint8Array(chunkBuffer);
                corruptedData.set(original, 0);
                corruptedData[corruptedData.length - 1] = 0xFF;

                payload.payload.data = corruptedData.buffer;
                payload.payload.chunkHash = "corrupt-test-hash";
                payload.payload.fileHash = fileHash;
                payload.payload.name = file.name;
                payload.payload.size = file.size;

                addDebugLog("Inserted corruption test payload: transferId=" + transferId + ", chunkIndex=" + index);
                globalThis.__FORCE_TRANSFER_CORRUPTION__ = false;
            }

            if (typeof globalThis !== "undefined" && globalThis.__FORCE_TRANSFER_FAILURE__) {
                addDebugLog("Forced send failure test: transferId=" + transferId + ", chunkIndex=" + index);
                globalThis.__FORCE_TRANSFER_FAILURE__ = false;
                throw new Error("forced-transfer-failure");
            }

            transferState.pendingChunks.add(index);

            const retryTimer = setTimeout(async () => {
                const activeTransfer = outgoingTransferState.get(transferId);

                if (!activeTransfer || activeTransfer.ackedChunks.has(index)) {
                    return;
                }

                if (connection && connection.open) {
                    const retryPayload = await buildChunkPayload(file, fileHash, transferId, index, totalChunks);
                    safeSendToConnection(connection, retryPayload);
                    addDebugLog("Chunk resend timeout: " + index + "/" + totalChunks);
                }
            }, 4000);

            transferState.retryTimers.set(index, retryTimer);
            safeSendToConnection(connection, payload);

            const percent = ((index + 1) / totalChunks) * 100;
            updateTransferProgress("Sending", percent);
            addDebugLog("File chunk sent: " + file.name + " (" + (index + 1) + "/" + totalChunks + ")");
        }

        if (typeof window !== "undefined" && window.__p2pDebug) {
            const totalSent = runtimeStats && runtimeStats.transfers ? runtimeStats.transfers.totalSentBytes + file.size : file.size;
            window.__p2pDebug.updateTransfer({
                totalSentBytes: totalSent,
                activeTransfer: null,
                lastTransfer: file.name
            });
            window.__p2pDebug.pushEvent("file-transfer-sent", {
                fileName: file.name,
                size: file.size,
                totalSentBytes: totalSent
            });
        }
        addSystemMessage("Large file sent in chunks: " + file.name);

    } catch (error) {
        if (error && error.message === "transfer-cancelled") {
            if (connection && connection.open) {
                safeSendToConnection(connection, buildProtocolEnvelope(
                    "file-transfer-cancelled",
                    { name: file.name, reason: "user-cancelled" },
                    { transferId, name: file.name }
                ));
            }
            addSystemMessage("File transfer was stopped: " + file.name);
            addDebugLog("Send-stop notification sent: " + transferId + " / " + file.name);
        } else {
            console.error("File transfer error:", error);
            if (typeof showFailureAlert === "function") {
                showFailureAlert("The file transfer was interrupted and stopped.", String(error));
            }
            addSystemMessage("An error occurred during file transfer");
        }
    } finally {
        cleanupTransferState(transferId);
        cancelTransferRequested = false;
        transferCancelReason = null;
        setCancelTransferButtonVisible(false);
        hideTransferProgress();
        selectedFile = null;
        if (fileInput) {
            fileInput.value = "";
        }
    }
}

function recordTransferVolume(direction, size, meta = {}) {
    if (!Number.isFinite(size) || size <= 0) {
        return;
    }

    if (typeof window !== "undefined" && window.__p2pDebug) {
        if (direction === "sent") {
            const currentValue = Number(runtimeStats && runtimeStats.transfers ? runtimeStats.transfers.totalSentBytes : 0) || 0;
            window.__p2pDebug.updateTransfer({
                totalSentBytes: currentValue + size,
                lastTransfer: meta.fileName || null,
                activeTransfer: null
            });
        }

        if (direction === "received") {
            const currentValue = Number(runtimeStats && runtimeStats.transfers ? runtimeStats.transfers.totalReceivedBytes : 0) || 0;
            window.__p2pDebug.updateTransfer({
                totalReceivedBytes: currentValue + size,
                lastTransfer: meta.fileName || null,
                activeTransfer: null
            });
        }

        window.__p2pDebug.pushEvent(direction === "sent" ? "file-bytes-sent" : "file-bytes-received", {
            fileName: meta.fileName || null,
            size,
            direction
        });
    }
}

async function handleIncomingFileChunk(data, conn) {
    const transferId = data.transferId || data.payload?.transferId;
    const chunkIndex = data.chunkIndex ?? data.payload?.chunkIndex;
    const totalChunks = data.totalChunks ?? data.payload?.totalChunks;
    const actualPayload = data.payload && typeof data.payload === "object" ? data.payload : data;

    if (!transferId) {
        return false;
    }

    if (!incomingFileChunks.has(transferId)) {
        incomingFileChunks.set(transferId, {
            name: actualPayload.name || data.name,
            mime: actualPayload.mime || data.mime || "application/octet-stream",
            size: actualPayload.size || data.size,
            fileHash: actualPayload.fileHash || data.fileHash || null,
            totalChunks,
            chunks: new Map()
        });
    }

    const item = incomingFileChunks.get(transferId);
    const receivedChunk = new Uint8Array(actualPayload.data || data.data);
    const chunkHash = await computeSha256(receivedChunk.buffer);

    if (actualPayload.chunkHash && actualPayload.chunkHash !== chunkHash) {
        addSystemMessage("Chunk integrity check failed: " + actualPayload.name);
        if (typeof attemptConnectionRecovery === "function") {
            attemptConnectionRecovery(conn);
        }
        if (typeof showFailureAlert === "function") {
            showFailureAlert("File corruption detected. Requesting a resend.", `transferId=${transferId}, chunkIndex=${chunkIndex}`);
        }

        if (conn && conn.open) {
            safeSendToConnection(conn, buildProtocolEnvelope(
                "file-chunk-request",
                { reason: "hash-mismatch" },
                { transferId, chunkIndex, mime: "application/octet-stream" }
            ));
        }

        incomingFileChunks.delete(transferId);
        return false;
    }

    item.chunks.set(chunkIndex, receivedChunk);

    if (conn && conn.open) {
        safeSendToConnection(conn, buildProtocolEnvelope(
            "file-chunk-ack",
            {},
            { transferId, chunkIndex, totalChunks }
        ));
    }

    const percent = (item.chunks.size / totalChunks) * 100;
    updateTransferProgress("Receiving", percent);
    addDebugLog("Received chunk: " + item.chunks.size + "/" + totalChunks + " (" + data.name + ")");

    if (item.chunks.size !== totalChunks) {
        return false;
    }

    recordTransferVolume("received", Number(item.size) || 0, { fileName: item.name || "file" });

    const orderedChunks = Array.from({ length: totalChunks }, (_, index) => item.chunks.get(index) || null).filter(Boolean);
    if (orderedChunks.length !== totalChunks) {
        incomingFileChunks.delete(transferId);
        return false;
    }

    const combinedBlob = new Blob(orderedChunks, { type: item.mime });
    const combinedBuffer = await combinedBlob.arrayBuffer();

    if (item.fileHash) {
        const finalHash = await computeSha256(combinedBuffer);
        if (item.fileHash !== finalHash) {
            addSystemMessage("File integrity check failed: " + item.name);
            incomingFileChunks.delete(transferId);
            hideTransferProgress();
            return false;
        }
    }

    const isVideoFile = typeof item.mime === "string" && item.mime.startsWith("video/");
    const isImageFile = typeof item.mime === "string" && item.mime.startsWith("image/");

    if (isImageFile) {
        const imageDataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error("image-preview-read-failed"));
            reader.readAsDataURL(new Blob([combinedBuffer], { type: item.mime }));
        });
        addImageMessage(item.name, imageDataUrl, false);
    } else if (isVideoFile) {
        const videoUrl = URL.createObjectURL(new Blob([combinedBuffer], { type: item.mime }));
        addVideoMessage(item.name, videoUrl, item.mime, false);
    } else {
        addFileMessage(item.name, combinedBuffer, item.mime, item.size, false);
    }

    hideTransferProgress();
    incomingFileChunks.delete(transferId);
    return true;
}

if (typeof window !== "undefined") {
    window.incomingFileChunks = incomingFileChunks;
    window.outgoingTransferState = outgoingTransferState;
}
