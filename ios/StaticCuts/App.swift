import SwiftUI
import WebKit

// The Static-Cuts iPhone app: the site in a full-screen window, like the
// Android app. Its user agent says "StaticCutsApp/iOS" so the site knows
// (it hides buying premium here: App Store rules).
//
// Still to add before the App Store (Apple wants more than a website):
// instant notifications (Firebase / APNs), a home screen widget, Share to
// Static-Cuts (a share extension) and Local Cuts from the Files app.
// iPhone doesn't let apps see what other apps play, so no scrobbling.
@main
struct StaticCutsApp: App {
    var body: some Scene {
        WindowGroup {
            SiteView(url: URL(string: "https://static-cuts.com/")!)
                .ignoresSafeArea()
                .background(Color(red: 0.043, green: 0.043, blue: 0.047))
                .preferredColorScheme(.dark)
        }
    }
}

struct SiteView: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "StaticCutsApp/iOS/" + (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0.043, green: 0.043, blue: 0.047, alpha: 1)
        let refresh = UIRefreshControl()
        refresh.addTarget(context.coordinator, action: #selector(Coordinator.reload(_:)), for: .valueChanged)
        web.scrollView.refreshControl = refresh
        context.coordinator.web = web
        web.load(URLRequest(url: url))
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        weak var web: WKWebView?

        @objc func reload(_ sender: UIRefreshControl) {
            web?.reload()
            sender.endRefreshing()
        }

        // Static-Cuts pages and Spotify's log-in stay in the app; anything
        // else (Spotify songs, YouTube...) opens outside it.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url, let host = url.host else { return decisionHandler(.allow) }
            let inApp = host == "static-cuts.com" || host.hasSuffix(".static-cuts.com") || host.hasSuffix(".supabase.co")
                || ["accounts.spotify.com", "challenge.spotify.com", "login.spotify.com"].contains(host)
            if inApp || action.targetFrame?.isMainFrame == false { return decisionHandler(.allow) }
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
        }
    }
}
