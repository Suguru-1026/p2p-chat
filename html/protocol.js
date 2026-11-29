const FILE_CHUNK_SIZE = 512 * 1024;
const PROTOCOL_VERSION = 1;

function buildProtocolEnvelope(type, payload = {}, options = {}) {
    const envelope = {
        protocolVersion: PROTOCOL_VERSION,
        type,
        transferId: options.transferId || payload.transferId || null,
        chunkIndex: Number.isInteger(options.chunkIndex) ? options.chunkIndex : (
            Number.isInteger(payload.chunkIndex) ? payload.chunkIndex : null
        ),
        totalChunks: Number.isInteger(options.totalChunks) ? options.totalChunks : (
            Number.isInteger(payload.totalChunks) ? payload.totalChunks : null
        ),
        name: options.name || payload.name || null,
        mime: options.mime || payload.mime || "application/octet-stream",
        charset: options.charset || payload.charset || "utf-8",
        size: options.size ?? payload.size ?? null,
        fileHash: options.fileHash || payload.fileHash || null,
        chunkHash: options.chunkHash || payload.chunkHash || null,
        createdAt: Date.now(),
        payload: payload && typeof payload === "object" ? payload : { value: payload }
    };

    if (type === "text") {
        envelope.payload = {
            text: typeof payload.text === "string" ? payload.text : String(payload),
            charset: envelope.charset
        };
    }

    return envelope;
}

function normalizeIncomingEnvelope(data) {
    if (!data || typeof data !== "object") {
        return {
            legacy: true,
            data
        };
    }

    if (data.protocolVersion === PROTOCOL_VERSION && typeof data.type === "string") {
        return {
            legacy: false,
            data
        };
    }

    return {
        legacy: true,
        data
    };
}

function setSendControlsLocked(locked) {
    if (!sendButton || !attach) {
        return;
    }

    sendButton.disabled = locked;
    attach.disabled = locked;
}

function safeSendToConnection(conn, payload) {
    if (!conn || !conn.open) {
        if (typeof attemptConnectionRecovery === "function") {
            attemptConnectionRecovery(conn);
        }
        if (typeof showFailureAlert === "function") {
            showFailureAlert(
                "The connection is closed, so the data could not be sent.",
                "DataChannel not open"
            );
        }
        return false;
    }

    try {
        conn.send(payload);
        return true;
    } catch (error) {
        console.error("DataChannel send failed:", error);
        if (typeof addDebugLog === "function") {
            addDebugLog("DataChannel send failed: " + String(error));
        }
        if (typeof attemptConnectionRecovery === "function") {
            attemptConnectionRecovery(conn);
        }
        if (typeof showFailureAlert === "function") {
            showFailureAlert(
                "Data transmission failed. The peer connection may be broken.",
                String(error)
            );
        }
        return false;
    }
}

async function computeSha256(buffer) {
    if (typeof crypto === "undefined" || !crypto.subtle) {
        throw new Error("Web Crypto API is not available");
    }

    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");
}
