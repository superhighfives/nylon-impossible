import Foundation
import Testing
@testable import Nylon_Impossible

@Suite("WebSocket transient network drops")
struct WebSocketServiceTests {
    @Test("a lost connection is transient (Sentry NSURLErrorDomain -1005)")
    func connectionLost() {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost)
        #expect(WebSocketService.isTransientNetworkDrop(error))
    }

    @Test("a POSIX connection abort is transient (Sentry NSPOSIXErrorDomain 53)")
    func connectionAborted() {
        let error = NSError(domain: NSPOSIXErrorDomain, code: Int(ECONNABORTED))
        #expect(WebSocketService.isTransientNetworkDrop(error))
    }

    @Test("a URL error wrapping a POSIX reset is transient")
    func wrappedReset() {
        let underlying = NSError(domain: NSPOSIXErrorDomain, code: Int(ECONNRESET))
        let error = NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorUnknown,
            userInfo: [NSUnderlyingErrorKey: underlying]
        )
        #expect(WebSocketService.isTransientNetworkDrop(error))
    }

    @Test("being offline or timing out is transient")
    func offlineAndTimeout() {
        #expect(WebSocketService.isTransientNetworkDrop(
            NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet)
        ))
        #expect(WebSocketService.isTransientNetworkDrop(
            NSError(domain: NSURLErrorDomain, code: NSURLErrorTimedOut)
        ))
    }

    @Test("a TLS handshake cut off by a dropped connection is transient (Sentry NSURLErrorDomain -1200)")
    func tlsClosedDuringHandshake() {
        let error = NSError(
            domain: NSURLErrorDomain,
            code: NSURLErrorSecureConnectionFailed,
            userInfo: ["_kCFStreamErrorCodeKey": -9816, "_kCFStreamErrorDomainKey": 3]
        )
        #expect(WebSocketService.isTransientNetworkDrop(error))
    }

    @Test("a TLS certificate failure still reaches Sentry")
    func tlsCertificateFailure() {
        #expect(!WebSocketService.isTransientNetworkDrop(
            NSError(
                domain: NSURLErrorDomain,
                code: NSURLErrorSecureConnectionFailed,
                userInfo: ["_kCFStreamErrorCodeKey": -9807, "_kCFStreamErrorDomainKey": 3]
            )
        ))
        #expect(!WebSocketService.isTransientNetworkDrop(
            NSError(domain: NSURLErrorDomain, code: NSURLErrorSecureConnectionFailed)
        ))
    }

    @Test("real failures still reach Sentry")
    func realFailures() {
        #expect(!WebSocketService.isTransientNetworkDrop(
            NSError(domain: NSURLErrorDomain, code: NSURLErrorBadServerResponse)
        ))
        #expect(!WebSocketService.isTransientNetworkDrop(
            NSError(domain: NSURLErrorDomain, code: NSURLErrorUserAuthenticationRequired)
        ))
        #expect(!WebSocketService.isTransientNetworkDrop(
            NSError(domain: "Nylon", code: 1)
        ))
    }
}

@Suite("WebSocket URL")
struct WebSocketURLTests {
    @Test("the socket URL carries the ticket and no session token")
    func ticketOnly() throws {
        let url = try #require(WebSocketService.socketURL(
            apiBaseURL: URL(string: "https://api.nylonimpossible.com")!,
            ticket: "abc-DEF_123"
        ))
        #expect(url.absoluteString == "wss://api.nylonimpossible.com/ws?ticket=abc-DEF_123")
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        #expect(items.map(\.name) == ["ticket"])
        #expect(!url.absoluteString.contains("token"))
    }

    @Test("a local http API gets a ws socket")
    func localScheme() {
        let url = WebSocketService.socketURL(
            apiBaseURL: URL(string: "http://localhost:8787")!,
            ticket: "t"
        )
        #expect(url?.absoluteString == "ws://localhost:8787/ws?ticket=t")
    }

    @Test("the ticket is percent-encoded")
    func encoded() {
        let url = WebSocketService.socketURL(
            apiBaseURL: URL(string: "https://api.nylonimpossible.com")!,
            ticket: "a+b/c=&d"
        )
        #expect(url?.absoluteString == "wss://api.nylonimpossible.com/ws?ticket=a%2Bb%2Fc%3D%26d")
    }
}

/// A socket whose handshake the test settles: `refuse` fails it the way
/// URLSession reports a 401 on upgrade (-1011, in `receive`); `open` answers
/// the ping. Until then, receives and pings wait.
nonisolated final class MockWebSocket: WebSocketConnecting, @unchecked Sendable {
    private var receiveHandlers: [@Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void] = []
    private var pongHandlers: [@Sendable (Error?) -> Void] = []
    private(set) var sent: [URLSessionWebSocketTask.Message] = []
    private(set) var resumed = false

    func resume() { resumed = true }
    func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {}
    func send(
        _ message: URLSessionWebSocketTask.Message,
        completionHandler: @escaping @Sendable (Error?) -> Void
    ) {
        sent.append(message)
        completionHandler(nil)
    }
    func receive(
        completionHandler: @escaping @Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void
    ) {
        receiveHandlers.append(completionHandler)
    }
    func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) {
        pongHandlers.append(pongReceiveHandler)
    }

    func refuse() {
        let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorBadServerResponse)
        pongHandlers.forEach { $0(error) }
        receiveHandlers.forEach { $0(.failure(error)) }
        pongHandlers = []
        receiveHandlers = []
    }

    func open() {
        pongHandlers.forEach { $0(nil) }
        pongHandlers = []
    }

    /// The server sends a text message, before or without any pong.
    func deliver(_ text: String) {
        let handlers = receiveHandlers
        receiveHandlers = []
        handlers.forEach { $0(.success(.string(text))) }
    }
}

@Suite("WebSocket reconnects")
@MainActor
struct WebSocketReconnectTests {
    /// Drives a `WebSocketService` with mock sockets, a sleep that returns
    /// at once (recording its delay), and a reporter that counts.
    final class Harness {
        var sockets: [MockWebSocket] = []
        var urls: [URL] = []
        var delays: [TimeInterval] = []
        var captures: [String] = []
        var breadcrumbs: [String] = []
        var syncs = 0
        let api = MockAPIService()
        var service: WebSocketService!

        init() {
            service = WebSocketService(
                apiService: api,
                makeSocket: { [unowned self] url in
                    let socket = MockWebSocket()
                    self.sockets.append(socket)
                    self.urls.append(url)
                    return socket
                },
                sleep: { [unowned self] delay in self.delays.append(delay) },
                reporter: WebSocketErrorReporter(
                    capture: { [unowned self] _, event in self.captures.append(event) },
                    breadcrumb: { [unowned self] in self.breadcrumbs.append($0) }
                )
            )
            service.onSyncNeeded = { [unowned self] in self.syncs += 1 }
        }

        /// Lets the service's main-actor hops run until `count` sockets exist.
        func waitForSocket(_ count: Int) async throws {
            for _ in 0..<1000 where sockets.count < count {
                await Task.yield()
            }
            try #require(sockets.count == count)
        }

        /// Lets pending main-actor hops (a pong landing) run.
        func settle() async {
            for _ in 0..<50 { await Task.yield() }
        }

        /// Lets the service's hops run until `count` ticket requests have started.
        func waitForTicket(_ count: Int) async throws {
            for _ in 0..<1000 where api.createWsTicketCallCount < count {
                await Task.yield()
            }
            try #require(api.createWsTicketCallCount == count)
        }
    }

    @Test("refused handshakes back off 1, 2, 4… up to 30 s, and never count as connected")
    func refusedHandshakesBackOff() async throws {
        let harness = Harness()
        let service = harness.service!
        service.connect()

        for attempt in 1...7 {
            try await harness.waitForSocket(attempt)
            let socket = harness.sockets[attempt - 1]
            #expect(socket.resumed)
            #expect(!service.isConnected)
            service.notifyChanged()
            #expect(socket.sent.isEmpty)
            socket.refuse()
        }
        try await harness.waitForSocket(8)
        service.disconnect()

        #expect(harness.delays == [1, 2, 4, 8, 16, 30, 30])
    }

    @Test("a run of refused handshakes sends Sentry one event and breadcrumbs for the rest")
    func oneCapturePerRun() async throws {
        let harness = Harness()
        harness.service.connect()

        for attempt in 1...5 {
            try await harness.waitForSocket(attempt)
            harness.sockets[attempt - 1].refuse()
        }
        try await harness.waitForSocket(6)
        harness.service.disconnect()

        #expect(harness.captures == ["receive"])
        #expect(harness.breadcrumbs.count == 4)
    }

    @Test("an accepted handshake connects, resets the delay and ends the run of failures")
    func openEndsTheRun() async throws {
        let harness = Harness()
        let service = harness.service!
        service.connect()

        for attempt in 1...3 {
            try await harness.waitForSocket(attempt)
            harness.sockets[attempt - 1].refuse()
        }
        try await harness.waitForSocket(4)
        #expect(service.reconnectDelay == 8)

        let accepted = harness.sockets[3]
        accepted.open()
        await harness.settle()
        #expect(service.isConnected)
        #expect(service.reconnectDelay == 1)
        service.notifyChanged()
        #expect(accepted.sent.count == 1)

        // The connection drops and the next handshake is refused: a new run,
        // so Sentry hears about it again, after 1 s.
        accepted.refuse()
        try await harness.waitForSocket(5)
        #expect(!service.isConnected)
        harness.sockets[4].refuse()
        try await harness.waitForSocket(6)
        service.disconnect()

        #expect(harness.captures == ["receive", "receive"])
        #expect(harness.delays == [1, 2, 4, 1, 2])
    }

    @Test("connecting while a reconnect fetches its ticket doesn't open a second socket")
    func connectDuringReconnectTicket() async throws {
        let harness = Harness()
        let service = harness.service!
        service.connect()
        try await harness.waitForSocket(1)

        // The reconnect's timer fires and it waits on its ticket, with no
        // socket yet, when the app comes to the foreground and connects.
        harness.api.createWsTicketHeld = true
        harness.sockets[0].refuse()
        for _ in 0..<1000 where harness.api.createWsTicketCallCount < 2 {
            await Task.yield()
        }
        try #require(harness.api.createWsTicketCallCount == 2)
        service.connect()
        harness.api.createWsTicketHeld = false

        try await harness.waitForSocket(2)
        await harness.settle()
        service.disconnect()

        #expect(harness.sockets.count == 2)
        #expect(harness.api.createWsTicketCallCount == 2)
    }

    @Test("disconnecting while connect() fetches its ticket leaves no socket")
    func disconnectDuringConnectTicket() async throws {
        let harness = Harness()
        harness.api.createWsTicketHeld = true
        harness.service.connect()
        try await harness.waitForTicket(1)

        // The app goes inactive before the ticket comes back.
        harness.service.disconnect()
        harness.api.createWsTicketHeld = false
        await harness.settle()

        #expect(harness.sockets.isEmpty)
        #expect(harness.delays.isEmpty)
        #expect(harness.captures.isEmpty)
        #expect(harness.breadcrumbs.isEmpty)
    }

    @Test("disconnecting while a reconnect fetches its ticket schedules nothing")
    func disconnectDuringReconnectTicket() async throws {
        let harness = Harness()
        harness.service.connect()
        try await harness.waitForSocket(1)

        // The socket drops, and the reconnect waits on its ticket.
        harness.api.createWsTicketHeld = true
        harness.sockets[0].refuse()
        try await harness.waitForTicket(2)
        let captures = harness.captures
        let breadcrumbs = harness.breadcrumbs

        // Disconnecting cancels the request, as `URLSession` would.
        harness.service.disconnect()
        harness.api.createWsTicketError = URLError(.cancelled)
        harness.api.createWsTicketHeld = false
        await harness.settle()
        // Without the fix the cancelled ticket keeps failing and rescheduling.
        // Park any such attempt, so it fails here instead of outliving the
        // harness and crashing the run.
        harness.api.createWsTicketHeld = true
        harness.service.disconnect()
        await harness.settle()

        #expect(harness.sockets.count == 1)
        #expect(harness.delays == [1])
        #expect(harness.api.createWsTicketCallCount == 2)
        #expect(harness.captures == captures)
        #expect(harness.breadcrumbs == breadcrumbs)
    }

    @Test("two connect() calls in one turn open one socket")
    func twoConnectsInOneTurn() async throws {
        let harness = Harness()
        harness.service.connect()
        harness.service.connect()

        try await harness.waitForSocket(1)
        await harness.settle()
        harness.service.disconnect()

        #expect(harness.sockets.count == 1)
        #expect(harness.api.createWsTicketCallCount == 1)
    }

    @Test("connecting after a disconnect mid-ticket uses a fresh ticket, as after signing out and in")
    func connectAfterDisconnectUsesFreshTicket() async throws {
        let harness = Harness()
        harness.api.createWsTicketResponse = "first-account"
        harness.api.createWsTicketHeld = true
        harness.service.connect()
        try await harness.waitForTicket(1)

        // Signing out disconnects; the old account's ticket lands after.
        harness.service.disconnect()
        harness.api.createWsTicketHeld = false
        await harness.settle()

        // The next account signs in and connects.
        harness.api.createWsTicketResponse = "second-account"
        harness.service.connect()
        try await harness.waitForSocket(1)
        await harness.settle()
        harness.service.disconnect()

        #expect(harness.api.createWsTicketCallCount == 2)
        #expect(harness.sockets.count == 1)
        #expect(harness.urls.map(\.absoluteString).allSatisfy { $0.hasSuffix("ticket=second-account") })
    }

    @Test("a first sync message on opening asks for one sync, not two")
    func oneSyncOnOpen() async throws {
        let harness = Harness()
        harness.service.connect()
        try await harness.waitForSocket(1)

        harness.sockets[0].deliver(#"{"type":"sync"}"#)
        await harness.settle()
        #expect(harness.service.isConnected)
        #expect(harness.syncs == 1)

        harness.sockets[0].deliver(#"{"type":"sync"}"#)
        await harness.settle()
        harness.service.disconnect()
        #expect(harness.syncs == 2)
    }
}
