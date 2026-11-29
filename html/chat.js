// ========================================
// Connection handling
// ========================================

function setupConnection(conn) {

    connection = conn;

    addDebugLog(
        "Connection started: " +
        conn.peer
    );

    if (
        typeof updateDebugConnection ===
        "function"
    ) {

        updateDebugConnection(
            conn
        );

    }


    // ========================================
    // Actions after connection is established
    // ========================================

    conn.on(
        "open",
        () => {

            clearConnectionAttemptTimeout();
            setConnectionStatus(
                "Connected",
                CONNECTION_STATES.connected
            );

            addSystemMessage(
                "Connected"
            );

            addDebugLog(
                "DataConnection OPEN"
            );

            if (typeof updateDebugConnection === "function") {
                updateDebugConnection(conn);
            }

            if (typeof updateWebRTCStats === "function") {
                updateWebRTCStats(conn);
            }

            if (typeof setTimeout === "function") {
                setTimeout(() => {
                    if (typeof updateWebRTCStats === "function") {
                        updateWebRTCStats(conn);
                    }
                }, 500);
            }

        }
    );

    if (conn.open) {

        clearConnectionAttemptTimeout();
        setConnectionStatus(
            "Connected",
            CONNECTION_STATES.connected
        );

        addSystemMessage(
            "Connected"
        );

        if (typeof updateWebRTCStats === "function") {
            updateWebRTCStats(conn);
        }

    }


    // ========================================
    // Incoming data handling
    // ========================================

    conn.on(
        "data",
        async data => {

            addDebugLog(
                "Incoming data"
            );

            const normalized = normalizeIncomingEnvelope(data);
            const packet = normalized.legacy ? data : normalized.data;
            const packetPayload = packet && packet.payload ? packet.payload : packet;

            if (packet && packet.type === "file-chunk") {

                const isComplete =
                    await handleIncomingFileChunk(packet, conn);

                if (isComplete) {
                    addSystemMessage(
                        "File received"
                    );
                }

                return;

            }

            if (packet && packet.type === "file-chunk-ack") {

                const transferState =
                    outgoingTransferState.get(packet.transferId);

                if (transferState) {
                    const chunkIndex = packet.chunkIndex;
                    transferState.ackedChunks.add(chunkIndex);

                    const timer =
                        transferState.retryTimers.get(chunkIndex);

                    if (timer) {
                        clearTimeout(timer);
                        transferState.retryTimers.delete(chunkIndex);
                    }

                    transferState.pendingChunks.delete(chunkIndex);

                    const percent =
                        (transferState.ackedChunks.size / transferState.totalChunks) * 100;

                    updateTransferProgress(
                        "Sending",
                        percent
                    );

                    addDebugLog(
                        "Chunk ACK received: " +
                        chunkIndex +
                        "/" +
                        transferState.totalChunks
                    );

                    if (
                        transferState.ackedChunks.size ===
                        transferState.totalChunks
                    ) {
                        outgoingTransferState.delete(packet.transferId);
                        hideTransferProgress();
                        addSystemMessage(
                            "File upload completed"
                        );
                    }
                }

                return;

            }

            if (packet && packet.type === "file-transfer-cancelled") {

                const transferId = packet.transferId;
                const fileName = packet.name || packetPayload?.name || "file";

                incomingFileChunks.delete(transferId);
                hideTransferProgress();
                addSystemMessage(
                    "Peer stopped sending: " + fileName
                );
                addDebugLog(
                    "Send-stop notification received: " + transferId + " / " + fileName
                );

                return;

            }

            if (packet && packet.type === "file-chunk-request") {

                const transferState =
                    outgoingTransferState.get(packet.transferId);

                if (transferState && transferState.file && transferState.fileHash) {
                    const payload = await buildChunkPayload(
                        transferState.file,
                        transferState.fileHash,
                        packet.transferId,
                        packet.chunkIndex,
                        transferState.totalChunks
                    );

                    if (payload && conn && conn.open) {
                        safeSendToConnection(conn, payload);
                        addDebugLog(
                            "Chunk resend: " +
                            packet.chunkIndex
                        );
                    }
                }

                return;

            }

            if (packet && packet.type === "youtube") {

                const url = packetPayload && typeof packetPayload.url === "string" ? packetPayload.url : packet.url;
                const videoId = packetPayload && typeof packetPayload.videoId === "string" ? packetPayload.videoId : packet.videoId;

                if (url) {
                    addYoutubeMessage(url, false, videoId || extractYouTubeVideoId(url));
                } else {
                    addSystemMessage("YouTube video link was received, but it could not be parsed.");
                }

                return;

            }

            if (packet && packet.type === "text") {

                const text = packetPayload && typeof packetPayload.text === "string" ? packetPayload.text : packet.text;
                const youtubeVideoId = extractYouTubeVideoId(text || "");

                if (youtubeVideoId) {
                    addYoutubeMessage(text, false, youtubeVideoId);
                    return;
                }

                addMessage(
                    "Peer: " +
                    text,
                    false
                );

                return;

            }

            if (packet && packet.type === "image") {

                addImageMessage(
                    packet.name || packetPayload?.name,
                    packetPayload && packetPayload.data ? packetPayload.data : packet.data,
                    false
                );

                addDebugLog(
                    "Image received: " +
                    (packet.name || packetPayload?.name)
                );

                return;

            }

            if (packet && packet.type === "video") {

                addVideoMessage(
                    packet.name || packetPayload?.name,
                    packetPayload && packetPayload.data ? packetPayload.data : packet.data,
                    packet.mime || packetPayload?.mime,
                    false
                );

                addDebugLog(
                    "Video received: " +
                    (packet.name || packetPayload?.name)
                );

                return;

            }

            if (packet && packet.type === "file") {

                addFileMessage(
                    packet.name || packetPayload?.name,
                    packetPayload && packetPayload.data ? packetPayload.data : packet.data,
                    packet.mime || packetPayload?.mime,
                    packet.size || packetPayload?.size,
                    false
                );

                addDebugLog(
                    "File received: " +
                    (packet.name || packetPayload?.name) +
                    " (" +
                    (packet.size || packetPayload?.size) +
                    " bytes)"
                );

                return;

            }

            if (
                typeof data === "string"
            ) {

                addMessage(
                    "Peer: " +
                    data,
                    false
                );

                return;

            }

        }
    );


    // ========================================
    // Disconnect handling
    // ========================================

    conn.on(
        "close",
        () => {

            clearConnectionAttemptTimeout();
            setConnectionStatus(
                "Connection disconnected",
                CONNECTION_STATES.disconnected
            );

            addSystemMessage(
                "Connection disconnected"
            );

            addDebugLog(
                "DataConnection CLOSE"
            );

            if (!isManualDisconnect && connectionTargetId) {
                scheduleConnectionRetry(connectionTargetId);
            }

            connection = null;

        }
    );

    conn.on(
        "error",
        error => {

            console.error(
                "DataConnection error:",
                error
            );

            const errorMessage =
                error && error.message ? error.message : String(error);

            addSystemMessage(
                "Connection error occurred"
            );

            addDebugLog(
                "DataConnection ERROR: " + errorMessage
            );

            showFailureAlert(
                "The data connection is broken. Attempting reconnection.",
                errorMessage
            );

            if (!isManualDisconnect && connectionTargetId) {
                scheduleConnectionRetry(connectionTargetId);
            }

        }
    );

}


// ========================================
// File selection and send UI
// ========================================

let selectedFile = null;
let isTransmissionInProgress = false;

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

fileInput.addEventListener(
    "change",
    () => {

        selectedFile =
            fileInput.files[0] ||
            null;

        if (!selectedFile) {
            return;
        }

        addSystemMessage(
            "Attachment: " +
            selectedFile.name
        );

        addDebugLog(
            "Attachment selected: " +
            selectedFile.name
        );

    }
);


const CHUNKED_TRANSFER_THRESHOLD = 5 * 1024 * 1024;

// ========================================
// File picker
// ========================================

attach.addEventListener(
    "click",
    () => {

        fileInput.click();

    }
);


// ========================================
// Message and file sending
// ========================================

sendButton.addEventListener(
    "click",
    async () => {

        if (isTransmissionInProgress) {
            addSystemMessage(
                "Sending is in progress. Please wait a moment and try again."
            );
            return;
        }

        if (
            !connection ||
            !connection.open
        ) {

            addSystemMessage(
                "You are not connected yet"
            );

            return;

        }

        isTransmissionInProgress = true;
        setSendControlsLocked(true);
        setCancelTransferButtonVisible(Boolean(selectedFile));

        try {

            // ====================================
            // File upload flow
            // ====================================

            if (selectedFile) {

            const file =
                selectedFile;


            // ==================================
            // Image handling
            // ==================================

            if (
                file.type.startsWith(
                    "image/"
                )
            ) {

                if (
                    file.size >
                    CHUNKED_TRANSFER_THRESHOLD
                ) {

                    try {
                        await sendFileInChunks(
                            file,
                            connection
                        );

                        addDebugLog(
                            "Image chunk upload: " +
                            file.name
                        );

                        return;
                    } catch (error) {
                        console.error(
                            "Image chunk upload error:",
                            error
                        );
                        addSystemMessage(
                            "Image chunk upload failed"
                        );
                        return;
                    }

                }


                try {

                    const reader =
                        new FileReader();


                    reader.onload = () => {

                        safeSendToConnection(connection, {

                            type:
                                "image",

                            name:
                                file.name,

                            mime:
                                file.type,

                            data:
                                reader.result

                        });


                        addImageMessage(
                            file.name,
                            reader.result,
                            true
                        );


                        addDebugLog(
                            "Image upload: " +
                            file.name
                        );


                        selectedFile =
                            null;

                        fileInput.value =
                            "";

                    };


                    reader.onerror = () => {

                        addSystemMessage(
                            "Image loading failed"
                        );

                    };


                    reader.readAsDataURL(
                        file
                    );

                } catch (error) {

                    console.error(
                        "Image upload error:",
                        error
                    );

                    addSystemMessage(
                        "Image upload failed"
                    );

                }

                return;

            }


            // ==================================
            // Video handling
            // ==================================

            if (
                file.type.startsWith(
                    "video/"
                )
            ) {

                try {
                    await sendFileInChunks(
                        file,
                        connection
                    );

                    addDebugLog(
                        "Video upload: " +
                        file.name
                    );

                    return;

                } catch (error) {

                    console.error(
                        "Video upload error:",
                        error
                    );

                    addSystemMessage(
                        "Video upload failed"
                    );

                }

                return;

            }


            // ==================================
            // Regular file handling
            // ==================================

            try {

                if (
                    file.size >
                    CHUNKED_TRANSFER_THRESHOLD
                ) {

                    await sendFileInChunks(
                        file,
                        connection
                    );

                    return;

                }

                addDebugLog(
                    "Loading file: " +
                    file.name
                );


                const data =
                    await file.arrayBuffer();


                safeSendToConnection(connection, buildProtocolEnvelope(
                    "file",
                    {
                        name: file.name,
                        mime: file.type || "application/octet-stream",
                        size: file.size,
                        data: data
                    },
                    {
                        name: file.name,
                        mime: file.type || "application/octet-stream",
                        size: file.size
                    }
                ));


                addFileMessage(
                    file.name,
                    data,
                    file.type,
                    file.size,
                    true
                );


                addDebugLog(
                    "File upload: " +
                    file.name +
                    " (" +
                    file.size +
                    " bytes)"
                );


                selectedFile =
                    null;

                fileInput.value =
                    "";

            } catch (error) {

                console.error(
                    "File upload error:",
                    error
                );

                addSystemMessage(
                    "File loading failed"
                );

                addDebugLog(
                    "File upload ERROR"
                );

            }

                return;

            }


            // ====================================
            // Text sending
            // ====================================

            const message =
                messageInput.value.trim();


            if (!message) {
                return;
            }

            const youtubeVideoId = extractYouTubeVideoId(message);

            if (youtubeVideoId) {
                const youtubePayload = {
                    url: message,
                    videoId: youtubeVideoId,
                    charset: "utf-8"
                };

                safeSendToConnection(connection, buildProtocolEnvelope(
                    "youtube",
                    youtubePayload,
                    {
                        url: message,
                        videoId: youtubeVideoId,
                        charset: "utf-8"
                    }
                ));

                addYoutubeMessage(message, true, youtubeVideoId);
                messageInput.value = "";
                return;
            }


            safeSendToConnection(connection, buildProtocolEnvelope(
                "text",
                {
                    text: message,
                    charset: "utf-8"
                },
                {
                    charset: "utf-8"
                }
            ));


            addMessage(
                "You: " +
                message.replace(/\n/g, "\n"),
                true
            );


            messageInput.value =
                "";

        } finally {

            isTransmissionInProgress = false;
            setSendControlsLocked(false);
            setCancelTransferButtonVisible(false);
            cancelTransferRequested = false;
            transferCancelReason = null;

        }

    }
);


// ========================================
// Input controls
// ========================================

messageInput.addEventListener(
    "input",
    () => {

        messageInput.style.height = "auto";
        const maxHeight = 180;
        const nextHeight = Math.min(
            messageInput.scrollHeight,
            maxHeight
        );

        messageInput.style.height = `${nextHeight}px`;
        messageInput.style.overflowY =
            nextHeight >= maxHeight ? "auto" : "hidden";

    }
);

messageInput.addEventListener(
    "keydown",
    event => {

        if (
            event.key !==
            "Enter"
        ) {

            return;

        }

        if (isTransmissionInProgress) {
            return;
        }

        if (event.shiftKey) {
            return;
        }


        event.preventDefault();


        // ====================================
        // When a file is attached
        // ====================================

        if (selectedFile) {

            addSystemMessage(
                "An attachment is ready. Press the send button."
            );

            return;

        }


        // ====================================
        // Text sending
        // ====================================

        sendButton.click();

    }
);


// ========================================
// Text message rendering
// ========================================

function safeTextValue(value, fallback = "") {
    if (value === null || value === undefined) {
        return fallback;
    }

    if (typeof value === "string") {
        return value;
    }

    if (typeof value === "number" || typeof value === "boolean") {
        return String(value);
    }

    try {
        return String(value);
    } catch (error) {
        return fallback;
    }
}

function decodeTextPayload(data, fallbackName = "text-file") {
    if (data === null || data === undefined) {
        return "";
    }

    const view = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (!view.length) {
        return "";
    }

    const hasUtf8Bom = view[0] === 0xEF && view[1] === 0xBB && view[2] === 0xBF;
    const hasUtf16Bom = view[0] === 0xFF && view[1] === 0xFE || view[0] === 0xFE && view[1] === 0xFF;

    if (hasUtf8Bom) {
        const sliced = view.slice(3);
        return new TextDecoder("utf-8").decode(sliced);
    }

    if (hasUtf16Bom) {
        const utf16 = new Uint16Array(view.buffer, view.byteOffset + 2, Math.floor((view.byteLength - 2) / 2));
        return Array.from(utf16)
            .map(code => String.fromCharCode(code))
            .join("");
    }

    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(view);
    } catch (error) {
        try {
            return new TextDecoder("utf-16le", { fatal: true }).decode(view);
        } catch (decodeError) {
            return new TextDecoder("latin1").decode(view).replace(/\u0000/g, "");
        }
    }
}

function extractYouTubeVideoId(input) {
    if (typeof input !== "string") {
        return null;
    }

    const trimmed = input.trim();
    if (!trimmed) {
        return null;
    }

    const patterns = [
        /(?:https?:\/\/)?(?:www\.)?youtube\.com\/watch\?v=([^&\s]+)/i,
        /(?:https?:\/\/)?(?:www\.)?youtu\.be\/([^?\s]+)/i,
        /(?:https?:\/\/)?(?:www\.)?youtube\.com\/embed\/([^?\s]+)/i,
        /(?:https?:\/\/)?(?:www\.)?youtube\.com\/shorts\/([^?\s]+)/i
    ];

    for (const pattern of patterns) {
        const match = trimmed.match(pattern);
        if (match && match[1]) {
            return match[1];
        }
    }

    return null;
}

function addYoutubeMessage(
    url,
    self = false,
    videoId = null
) {
    if (!url || typeof url !== "string") {
        return;
    }

    const resolvedVideoId = videoId || extractYouTubeVideoId(url);
    if (!resolvedVideoId) {
        addMessage(
            self ? "You: " + url : "Peer: " + url,
            self
        );
        return;
    }

    const container = document.createElement("div");
    container.className = "youtube-message";

    if (self) {
        container.classList.add("self");
    }

    const label = document.createElement("p");
    label.textContent = self ? "You: YouTube" : "Peer: YouTube";
    label.className = "youtube-label";

    const iframe = document.createElement("iframe");
    iframe.src = "https://www.youtube.com/embed/" + resolvedVideoId;
    iframe.title = "YouTube video player";
    iframe.loading = "lazy";
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.className = "youtube-iframe";

    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open on YouTube";
    link.className = "youtube-link";

    container.appendChild(label);
    container.appendChild(iframe);
    container.appendChild(link);

    messages.appendChild(container);
    messages.scrollTop = messages.scrollHeight;
}

function addMessage(
    text,
    self = false
) {

    const message =
        document.createElement(
            "div"
        );

    message.className =
        "message";


    if (self) {

        message.classList.add(
            "self"
        );

    }


    message.textContent =
        text;

    message.style.whiteSpace = "pre-wrap";


    messages.appendChild(
        message
    );


    messages.scrollTop =
        messages.scrollHeight;

}


// ========================================
// System messages
// ========================================

function addSystemMessage(
    text
) {

    const message =
        document.createElement(
            "div"
        );

    message.className =
        "system-message";


    message.textContent =
        text;

    message.style.whiteSpace = "pre-wrap";


    messages.appendChild(
        message
    );


    messages.scrollTop =
        messages.scrollHeight;

}


// ========================================
// Image rendering
// ========================================

function addImageMessage(
    name,
    data,
    self = false
) {

    const container =
        document.createElement(
            "div"
        );

    container.className =
        "image-message";


    if (self) {

        container.classList.add(
            "self"
        );

    }


    const label =
        document.createElement(
            "p"
        );


    label.textContent =
        self
            ? "You: " + name
            : "Peer: " + name;


    const image =
        document.createElement(
            "img"
        );


    image.src =
        data;


    image.alt =
        name;


    image.loading =
        "lazy";


    // ====================================
    // Image click
    // ====================================

    image.addEventListener(
        "click",
        () => {

            const overlay =
                document.createElement(
                    "div"
                );

            overlay.className =
                "image-overlay";
            overlay.setAttribute(
                "role",
                "dialog"
            );
            overlay.setAttribute(
                "aria-label",
                "Image preview"
            );

            const enlarged =
                document.createElement(
                    "img"
                );

            enlarged.src =
                data;
            enlarged.alt =
                name;
            enlarged.loading =
                "eager";
            enlarged.style.display =
                "block";
            enlarged.style.maxWidth =
                "90vw";
            enlarged.style.maxHeight =
                "90vh";
            enlarged.style.objectFit =
                "contain";
            enlarged.style.borderRadius =
                "8px";
            enlarged.style.boxShadow =
                "0 12px 40px rgba(0, 0, 0, 0.35)";

            const close =
                document.createElement(
                    "button"
                );

            close.type =
                "button";
            close.className =
                "image-close";
            close.textContent =
                "×";

            close.addEventListener(
                "click",
                (event) => {
                    event.stopPropagation();
                    overlay.remove();
                }
            );

            overlay.addEventListener(
                "click",
                (event) => {
                    if (event.target === overlay) {
                        overlay.remove();
                    }
                }
            );

            overlay.appendChild(
                enlarged
            );
            overlay.appendChild(
                close
            );

            document.body.appendChild(
                overlay
            );

        }
    );


    container.appendChild(
        label
    );

    container.appendChild(
        image
    );


    messages.appendChild(
        container
    );


    messages.scrollTop =
        messages.scrollHeight;

}


// ========================================
// Video rendering
// ========================================

function addVideoMessage(
    name,
    data,
    mime = "video/mp4",
    self = false
) {

    const container =
        document.createElement(
            "div"
        );

    container.className =
        "video-message";

    if (self) {
        container.classList.add(
            "self"
        );
    }

    const label =
        document.createElement(
            "p"
        );

    label.textContent =
        self
            ? "You: " + name
            : "Peer: " + name;

    const video =
        document.createElement(
            "video"
        );

    video.src = data;
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.style.maxWidth = "420px";
    video.style.maxHeight = "320px";
    video.style.width = "100%";
    video.style.borderRadius = "10px";
    video.style.background = "#000";
    video.style.display = "block";

    const info =
        document.createElement(
            "p"
        );

    info.textContent =
        mime || "video/mp4";
    info.style.fontSize = "12px";
    info.style.color = "#666";
    info.style.margin = "6px 0 0";

    container.appendChild(
        label
    );
    container.appendChild(
        video
    );
    container.appendChild(
        info
    );

    messages.appendChild(
        container
    );
    messages.scrollTop =
        messages.scrollHeight;

}


// ========================================
// File rendering
// ========================================

async function analyzeAudioBuffer(audioBuffer) {
    const channelData = [];
    const channelCount = audioBuffer.numberOfChannels;
    const sampleCount = audioBuffer.length;

    for (let i = 0; i < channelCount; i++) {
        channelData.push(audioBuffer.getChannelData(i));
    }

    let peak = 0;
    let sumSquares = 0;
    let lowEnergy = 0;
    let midEnergy = 0;
    let highEnergy = 0;
    let silentFrames = 0;

    const waveformSamples = 900;
    const waveform = new Float32Array(waveformSamples);

    for (let i = 0; i < sampleCount; i++) {
        const amplitude = Math.max(...channelData.map(channel => Math.abs(channel[i] || 0)));
        peak = Math.max(peak, amplitude);
        sumSquares += amplitude * amplitude;

        if (amplitude < 0.01) {
            silentFrames++;
        }

        const index = Math.min(waveformSamples - 1, Math.floor((i / sampleCount) * waveformSamples));
        const current = waveform[index] || 0;
        waveform[index] = Math.max(current, amplitude);
    }

    const rms = Math.sqrt(sumSquares / Math.max(1, sampleCount));
    const energyTotal = Math.max(1, sampleCount);
    const silentRatio = silentFrames / energyTotal;

    const spectrumSize = 512;
    const fft = new Float32Array(spectrumSize);
    const spectrumBins = [];

    for (let bin = 0; bin < spectrumSize; bin++) {
        let sum = 0;
        const start = Math.floor((bin / spectrumSize) * sampleCount);
        const end = Math.min(sampleCount, start + Math.max(1, Math.floor(sampleCount / spectrumSize)));

        for (let i = start; i < end; i++) {
            const amplitude = Math.max(...channelData.map(channel => Math.abs(channel[i] || 0)));
            sum += amplitude;
        }

        const value = end > start ? sum / (end - start) : 0;
        fft[bin] = value;
        spectrumBins.push(value);
    }

    const lowBand = spectrumBins.slice(0, Math.floor(spectrumBins.length * 0.15)).reduce((sum, value) => sum + value, 0);
    const midBand = spectrumBins.slice(Math.floor(spectrumBins.length * 0.15), Math.floor(spectrumBins.length * 0.5)).reduce((sum, value) => sum + value, 0);
    const highBand = spectrumBins.slice(Math.floor(spectrumBins.length * 0.5)).reduce((sum, value) => sum + value, 0);

    lowEnergy = lowBand / Math.max(1, spectrumBins.length);
    midEnergy = midBand / Math.max(1, spectrumBins.length);
    highEnergy = highBand / Math.max(1, spectrumBins.length);

    return {
        peak,
        rms,
        duration: audioBuffer.duration,
        sampleRate: audioBuffer.sampleRate,
        channels: channelCount,
        waveform,
        silentRatio,
        lowEnergy,
        midEnergy,
        highEnergy,
        dominantBand: (() => {
            const values = [lowEnergy, midEnergy, highEnergy];
            const idx = values.indexOf(Math.max(...values));
            return ["Low", "Mid", "High"][idx] || "Low";
        })()
    };
}

function renderAudioAnalysisOverlay(audioUrl, fileName, mime, fileData) {
    const overlay = document.createElement("div");
    overlay.className = "image-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "Audio analysis");

    const panel = document.createElement("div");
    panel.className = "audio-analysis-panel";

    const header = document.createElement("div");
    header.className = "audio-analysis-header";

    const title = document.createElement("h3");
    title.textContent = "Audio analysis: " + fileName;

    const close = document.createElement("button");
    close.type = "button";
    close.className = "image-close";
    close.textContent = "×";
    close.addEventListener("click", () => overlay.remove());

    header.appendChild(title);
    header.appendChild(close);

    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 220;
    canvas.className = "audio-analysis-canvas";

    const stats = document.createElement("div");
    stats.className = "audio-analysis-stats";

    const loading = document.createElement("p");
    loading.textContent = "Analyzing...";
    loading.className = "audio-analysis-loading";
    stats.appendChild(loading);

    panel.appendChild(header);
    panel.appendChild(canvas);
    panel.appendChild(stats);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    overlay.addEventListener("click", (event) => {
        if (event.target === overlay) {
            overlay.remove();
        }
    });

    (async () => {
        try {
            const response = await fetch(audioUrl);
            const arrayBuffer = await response.arrayBuffer();
            const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextCtor) {
                throw new Error("AudioContext is not supported in this browser");
            }

            const context = new AudioContextCtor();
            const decoded = await context.decodeAudioData(arrayBuffer.slice(0));
            const metrics = await analyzeAudioBuffer(decoded);

            const ctx = canvas.getContext("2d");
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            ctx.fillStyle = "#f7f7f7";
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            ctx.strokeStyle = "#4d7cff";
            ctx.lineWidth = 2;
            ctx.beginPath();

            for (let i = 0; i < metrics.waveform.length; i++) {
                const value = metrics.waveform[i] || 0;
                const x = (i / metrics.waveform.length) * canvas.width;
                const y = canvas.height / 2 - (value * canvas.height * 0.32);

                if (i === 0) {
                    ctx.moveTo(x, y);
                } else {
                    ctx.lineTo(x, y);
                }
            }

            ctx.stroke();

            ctx.fillStyle = "#1f1f1f";
            ctx.font = "12px sans-serif";
            ctx.fillText("Peak: " + metrics.peak.toFixed(3), 18, 26);
            ctx.fillText("RMS: " + metrics.rms.toFixed(3), 18, 44);
            ctx.fillText("Duration: " + metrics.duration.toFixed(2) + "s", 18, 62);
            ctx.fillText("Dominant band: " + metrics.dominantBand, 18, 80);

            stats.innerHTML = "";
            const statItems = [
                ["Peak", metrics.peak.toFixed(3)],
                ["RMS", metrics.rms.toFixed(3)],
                ["Duration", metrics.duration.toFixed(2) + " s"],
                ["Sample rate", metrics.sampleRate + " Hz"],
                ["Channels", String(metrics.channels)],
                ["Silent ratio", (metrics.silentRatio * 100).toFixed(1) + "%"],
                ["Low", metrics.lowEnergy.toFixed(3)],
                ["Mid", metrics.midEnergy.toFixed(3)],
                ["High", metrics.highEnergy.toFixed(3)]
            ];

            statItems.forEach(([label, value]) => {
                const item = document.createElement("div");
                item.className = "audio-analysis-stat";

                const name = document.createElement("span");
                name.textContent = label;

                const val = document.createElement("strong");
                val.textContent = value;

                item.appendChild(name);
                item.appendChild(val);
                stats.appendChild(item);
            });

            await context.close();
        } catch (error) {
            console.error("Audio analysis failed:", error);
            stats.innerHTML = "";
            const errorText = document.createElement("p");
            errorText.textContent = "Audio analysis failed: " + String(error && error.message ? error.message : error);
            errorText.className = "audio-analysis-error";
            stats.appendChild(errorText);
        }
    })();
}

function addFileMessage(
    name,
    data,
    mime,
    size,
    self = false
) {

    const container =
        document.createElement(
            "div"
        );

    container.className =
        "file-message";


    if (self) {

        container.classList.add(
            "self"
        );

    }


    // ====================================
    // File name
    // ====================================

    const label =
        document.createElement(
            "p"
        );


    label.textContent =
        self
            ? "You: " + name
            : "Peer: " + name;


    // ====================================
    // Size
    // ====================================

    const info =
        document.createElement(
            "p"
        );


    info.textContent =
        "Size: " +
        size +
        " bytes";


    // ====================================
    // Blob
    // ====================================

    const blob =
        new Blob(
            [data],
            {
                type:
                    mime ||
                    "application/octet-stream"
            }
        );


    const url =
        URL.createObjectURL(
            blob
        );


    const isTextFile =
        typeof mime === "string" &&
        (
            mime.startsWith("text/") ||
            mime.includes("json") ||
            mime.includes("javascript") ||
            mime.includes("xml") ||
            name.toLowerCase().endsWith(".txt") ||
            name.toLowerCase().endsWith(".csv") ||
            name.toLowerCase().endsWith(".md") ||
            name.toLowerCase().endsWith(".log") ||
            name.toLowerCase().endsWith(".json")
        );


    // ====================================
    // Audio detection
    // ====================================

    const isAudio =
        mime &&
        mime.startsWith(
            "audio/"
        );


    let audio = null;


    if (isAudio) {

        audio =
            document.createElement(
                "audio"
            );


        audio.controls =
            true;


        audio.preload =
            "metadata";


        audio.src =
            url;
    }


    const previewButton =
        document.createElement(
            "button"
        );


    previewButton.type =
        "button";
    previewButton.textContent =
        "View contents";


    if (isTextFile && size <= 2 * 1024 * 1024) {

        previewButton.addEventListener(
            "click",
            () => {

                const text =
                    decodeTextPayload(
                        new Uint8Array(data)
                    );

                const preview =
                    document.createElement(
                        "pre"
                    );

                preview.textContent =
                    safeTextValue(text, "(empty text file)");

                const overlay =
                    document.createElement(
                        "div"
                    );

                overlay.className =
                    "image-overlay";

                overlay.style.background =
                    "rgba(0, 0, 0, 0.8)";

                const close =
                    document.createElement(
                        "button"
                    );

                close.type =
                    "button";
                close.className =
                    "image-close";
                close.textContent =
                    "×";

                close.addEventListener(
                    "click",
                    () => {
                        overlay.remove();
                    }
                );

                overlay.addEventListener(
                    "click",
                    (event) => {
                        if (event.target === overlay) {
                            overlay.remove();
                        }
                    }
                );

                preview.style.width =
                    "min(90vw, 900px)";
                preview.style.maxHeight =
                    "80vh";
                preview.style.whiteSpace =
                    "pre-wrap";
                preview.style.wordBreak =
                    "break-word";
                preview.style.padding =
                    "20px";
                preview.style.borderRadius =
                    "8px";
                preview.style.background =
                    "#ffffff";
                preview.style.color =
                    "#111";
                preview.style.overflow =
                    "auto";
                preview.style.boxSizing =
                    "border-box";

                overlay.appendChild(
                    preview
                );
                overlay.appendChild(
                    close
                );

                document.body.appendChild(
                    overlay
                );

            }
        );

    } else {

        previewButton.disabled =
            true;
        previewButton.style.opacity =
            "0.5";
        previewButton.title =
            "Only text files can be previewed";

    }


    // ====================================
    // Download
    // ====================================

    const download =
        document.createElement(
            "a"
        );


    download.href =
        url;


    download.download =
        name;


    download.textContent =
        "Download";


    // ====================================
    // Display
    // ====================================

    container.appendChild(
        label
    );


    container.appendChild(
        info
    );


    if (audio) {

        const audioRow = document.createElement("div");
        audioRow.className = "audio-row";
        audioRow.appendChild(audio);

        const analyzeButton = document.createElement("button");
        analyzeButton.type = "button";
        analyzeButton.textContent = "Analyze";
        analyzeButton.className = "audio-analysis-button";
        analyzeButton.addEventListener("click", () => {
            renderAudioAnalysisOverlay(url, name, mime, data);
        });

        audioRow.appendChild(analyzeButton);
        container.appendChild(audioRow);

    }

    if (isTextFile && size <= 2 * 1024 * 1024) {

        container.appendChild(
            previewButton
        );

    }


    container.appendChild(
        download
    );


    messages.appendChild(
        container
    );


    messages.scrollTop =
        messages.scrollHeight;

}