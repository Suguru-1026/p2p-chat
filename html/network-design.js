// ========================================
// WebRTC connection design notes
// A design to avoid connection failures on school / internal network links
// ========================================

// Goals:
// - STUN alone is often insufficient on school or office networks
// - WebRTC connection failures should fall back in stages
// - The design should integrate cleanly with the existing PeerJS / DataChannel implementation

// ========================================
// 1. Connection design principles
// ========================================

const NETWORK_STRATEGY = {
    mode: "stun-first-fallback",
    phases: [
        "stun-check",
        "ice-retry",
        "turn-retry",
        "relay-fallback",
        "user-notification"
    ]
};

// 1-1. First steps
// - Use STUN to determine NAT / external IP information
// - Try direct connections first whenever possible
// - Prepare for staged fallback when direct attempts fail

// 1-2. Environment-specific handling
// - Home network: direct connections often work well
// - School / office network: UDP restrictions, firewalls, and NAT constraints are common
// - Therefore, the design should switch to relay immediately when direct connectivity fails

// ========================================
// 2. Runtime decision criteria
// ========================================

function evaluateConnectionFailureReason({
    iceState,
    connectionState,
    candidateTypes,
    retryCount,
    turnConfigured
}) {
    if (!iceState && retryCount === 0) {
        return "stun-not-yet-tested";
    }

    if (iceState === "failed" || connectionState === "failed") {
        if (turnConfigured) {
            return "turn-needed";
        }

        return "nat-or-firewall-blocked";
    }

    if (candidateTypes && candidateTypes.includes("relay")) {
        return "relay-route-used";
    }

    if (retryCount >= 3) {
        return "retry-limit-reached";
    }

    return "unknown-connection-problem";
}

// ========================================
// 3. Fallback strategy
// ========================================

const FALLBACK_STRATEGY = {
    stun: {
        description: "まず STUN で外部候補を確保し、P2P 接続を試す",
        goal: "direct-connection"
    },
    turn: {
        description: "STUN で繋がらない場合、TURN を使って relayed 接続を試す",
        goal: "reliable-relay"
    },
    relayServer: {
        description: "TURN も使えない場合は、WebSocket などの中継サーバーに切り替える",
        goal: "fallback-transport"
    },
    notifyUser: {
        description: "接続失敗の理由と次のアクションをユーザーに知らせる",
        goal: "user-awareness"
    }
};

// ========================================
// 4. Execution order
// ========================================

function getFallbackPlan({
    retryCount,
    turnConfigured,
    hasRelayCandidate,
    iceState,
    connectionState
}) {
    if (retryCount === 0) {
        return "stun-check";
    }

    if (iceState === "failed" || connectionState === "failed") {
        if (turnConfigured) {
            return "turn-retry";
        }

        return "relay-fallback";
    }

    if (hasRelayCandidate) {
        return "relay-used";
    }

    if (retryCount >= 3) {
        return "user-notification";
    }

    return "ice-retry";
}

// ========================================
// 5. Implementation notes
// ========================================

const IMPLEMENTATION_NOTES = [
    "小規模なネットワークでは、STUN だけで十分なことがある",
    "学校・社内回線では UDP や外部通信が制限されるので、P2P 接続が失敗しやすい",
    "TURN を使う前に、まずは接続失敗理由をユーザーに分かる形で確認する",
    "TURN が無い場合は、WebSocket relay などの中継サーバーへフォールバックする設計が必要",
    "接続が不安定な時は、ユーザーへ「ネットワーク環境を確認してください」と伝える"
];

// ========================================
// 6. Integration with the existing codebase
// ========================================

// To integrate with the existing main.js / peer.js / debug.js flow, the following order is simple and robust:
//
// 1. Call connectToPeerId()
// 2. Monitor fail / timeout / iceconnectionstatechange events
// 3. Determine the failure reason with evaluateConnectionFailureReason()
// 4. Choose the next action with getFallbackPlan()
// 5. Run applyTurnFallback() if TURN is available
// 6. If TURN is unavailable, emit relay fallback messages and logs
// 7. Record the failure in the UI status and debug log

// This allows the existing implementation to remain intact while reducing failures on school or office networks.

if (typeof window !== "undefined") {
    window.NETWORK_STRATEGY = NETWORK_STRATEGY;
    window.FALLBACK_STRATEGY = FALLBACK_STRATEGY;
    window.evaluateConnectionFailureReason = evaluateConnectionFailureReason;
    window.getFallbackPlan = getFallbackPlan;
    window.IMPLEMENTATION_NOTES = IMPLEMENTATION_NOTES;
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        NETWORK_STRATEGY,
        FALLBACK_STRATEGY,
        evaluateConnectionFailureReason,
        getFallbackPlan,
        IMPLEMENTATION_NOTES
    };
}
