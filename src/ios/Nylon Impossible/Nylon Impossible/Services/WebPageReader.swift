//
//  WebPageReader.swift
//  Nylon Impossible
//
//  `PageReading` in a web view nobody sees: for a page the API couldn't read
//  (built in the browser, or turning bots away), so `LinkTitleService` can
//  title the todo from what the device reads. A fresh, non-persistent data
//  store each time: no cookies, signed in to nothing.
//

import Foundation
import WebKit

final class WebPageReader: PageReading {
    /// Longest a page gets to load.
    static let loadTimeout: Duration = .seconds(20)
    /// After it loads, for a page that builds itself with script.
    static let settle: Duration = .seconds(2)
    /// How much of the page's text comes back.
    static let textLimit = 4_000

    func read(_ url: URL) async -> PageText? {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 844), configuration: configuration)
        let load = PageLoad()
        webView.navigationDelegate = load
        let timeout = Task { @MainActor in
            guard (try? await Task.sleep(for: Self.loadTimeout)) != nil else { return }
            load.finish(false)
        }
        defer {
            timeout.cancel()
            webView.stopLoading()
            webView.navigationDelegate = nil
        }

        let loaded = await withCheckedContinuation { continuation in
            load.continuation = continuation
            webView.load(URLRequest(url: url, timeoutInterval: 15))
        }
        guard loaded else { return nil }
        try? await Task.sleep(for: Self.settle)

        let script = "[document.title || '', document.body ? document.body.innerText.slice(0, \(Self.textLimit)) : '']"
        guard let parts = try? await webView.evaluateJavaScript(script) as? [String], parts.count == 2 else {
            return nil
        }
        return PageText(title: parts[0], text: parts[1])
    }
}

/// One page load's navigation delegate: resumes once, whichever comes first
/// of the load finishing, failing, or the timeout.
private final class PageLoad: NSObject, WKNavigationDelegate {
    var continuation: CheckedContinuation<Bool, Never>?

    func finish(_ loaded: Bool) {
        continuation?.resume(returning: loaded)
        continuation = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finish(true)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(false)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(false)
    }
}
