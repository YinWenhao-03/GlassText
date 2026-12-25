import AppKit
import Foundation
import UserNotifications

enum GlassUpdateError: Error { case invalidRelease, unavailable }
struct GlassRelease: Decodable {
    struct Asset: Decodable { let name: String; let browser_download_url: String; let size: Int; let state: String }
    let tag_name: String; let html_url: String; let draft: Bool; let prerelease: Bool; let assets: [Asset]
    static let repository = "https://github.com/YinWenhao-03/GlassText"
    static func version(_ value: String) -> [Int]? {
        guard value == value.trimmingCharacters(in: .whitespacesAndNewlines), value.range(of: "^v?(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$", options: .regularExpression) != nil else { return nil }
        let parts = (value.hasPrefix("v") ? String(value.dropFirst()) : value).split(separator: ".").compactMap { Int($0) }
        return parts.count == 3 && parts.allSatisfy({ $0 <= 9007199254740991 }) ? parts : nil
    }
    static func compare(_ a: String, _ b: String) -> Int? {
        guard let x = version(a), let y = version(b) else { return nil }
        for (left,right) in zip(x,y) { if left != right { return left > right ? 1 : -1 } }; return 0
    }
    func newer(than current: String, platform: String) throws -> GlassAvailableUpdate? {
        guard !draft, !prerelease, let order = Self.compare(tag_name,current), html_url == Self.repository + "/releases/tag/" + tag_name else { throw GlassUpdateError.invalidRelease }
        if order <= 0 { return nil }
        let number = tag_name.hasPrefix("v") ? String(tag_name.dropFirst()) : tag_name
        let name: String
        switch platform { case "darwin": name = "GlassText-macOS.zip"; case "win32": name = "GlassText-Windows-\(number)-x64.zip"; default: throw GlassUpdateError.invalidRelease }
        let download = Self.repository + "/releases/download/" + tag_name + "/" + name
        guard assets.contains(where: { $0.name == name && $0.browser_download_url == download && $0.size > 0 && $0.state == "uploaded" }), let pageURL = URL(string: html_url), let downloadURL = URL(string: download) else { throw GlassUpdateError.invalidRelease }
        return GlassAvailableUpdate(tag: tag_name,version: number, releaseURL: pageURL, downloadURL: downloadURL)
    }
}
struct GlassAvailableUpdate { let tag: String; let version: String; let releaseURL: URL; let downloadURL: URL }

final class GlassUpdateService: NSObject, UNUserNotificationCenterDelegate {
    let defaults: UserDefaults
    let currentVersion: String
    var latest: GlassAvailableUpdate?
    var status = "尚未检查更新"
    var checking = false
    var onChange: (() -> Void)?
    private var timer: Timer?
    private var startup: DispatchWorkItem?
    private var task: URLSessionDataTask?
    private var lastAttempt: Date?
    private var stopped = false
    private var pendingNotification: String?
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15; config.timeoutIntervalForResource = 20
        return URLSession(configuration: config)
    }()
    var automatic: Bool { get { defaults.object(forKey: "updates.automatic") == nil || defaults.bool(forKey: "updates.automatic") } set { let was = automatic; defaults.set(newValue,forKey: "updates.automatic"); onChange?(); if !was && newValue { check(manual: false) } } }
    var notifications: Bool { get { defaults.object(forKey: "updates.notifications") == nil || defaults.bool(forKey: "updates.notifications") } set { defaults.set(newValue,forKey: "updates.notifications"); onChange?() } }
    var lastChecked: Date? { let time = defaults.double(forKey: "updates.lastChecked"); return time > 0 && time <= Date().timeIntervalSince1970 + 300 ? Date(timeIntervalSince1970: time) : nil }
    init(defaults: UserDefaults, version: String) {
        self.defaults = defaults; currentVersion = version; super.init()
        if let cached = defaults.dictionary(forKey: "updates.latest") as? [String:String], let tag = cached["tag"], let page = cached["page"], let download = cached["download"] {
            let release = GlassRelease(tag_name: tag,html_url: page,draft: false,prerelease: false,assets: [GlassRelease.Asset(name: "GlassText-macOS.zip",browser_download_url: download,size: 1,state: "uploaded")])
            latest = try? release.newer(than: version,platform: "darwin"); if let latest = latest { status = "发现新版本 \(latest.version)" }
        }
    }
    func start() {
        let work = DispatchWorkItem { [weak self] in self?.check(manual: false) }; startup = work
        DispatchQueue.main.asyncAfter(deadline: .now()+5,execute: work)
        let ticker = Timer(timeInterval: 3600,repeats: true) { [weak self] _ in self?.check(manual: false) }; timer = ticker
        RunLoop.main.add(ticker,forMode: .common)
    }
    func stop() { stopped = true; startup?.cancel(); timer?.invalidate(); task?.cancel(); session.invalidateAndCancel() }
    func check(manual: Bool) {
        guard !checking, !stopped else { return }
        if !manual { guard automatic, lastChecked.map({ Date().timeIntervalSince($0) >= 86400 }) ?? true, lastAttempt.map({ Date().timeIntervalSince($0) >= 3600 }) ?? true else { return } }
        if let attempt = lastAttempt, Date().timeIntervalSince(attempt) < 30 { return }
        lastAttempt = Date(); checking = true; status = "正在检查新版本…"; onChange?()
        fetchSource(index: 0)
    }
    private func fetchSource(index: Int) {
        let sources = ["https://api.github.com/repos/YinWenhao-03/GlassText/releases/latest","https://yinwenhao.top/glasstext/latest.json"]
        var request = URLRequest(url: URL(string: sources[index])!)
        request.setValue("application/vnd.github+json",forHTTPHeaderField: "Accept"); request.setValue("GlassText-update-check",forHTTPHeaderField: "User-Agent")
        task = session.dataTask(with: request) { [weak self] data,response,error in
            DispatchQueue.main.async {
                guard let self = self, !self.stopped else { return }; self.task = nil
                do {
                    guard error == nil, let http = response as? HTTPURLResponse, http.statusCode == 200, let data = data, data.count <= 1024*1024 else { throw GlassUpdateError.unavailable }
                    let release = try JSONDecoder().decode(GlassRelease.self,from: data)
                    self.latest = try release.newer(than: self.currentVersion,platform: "darwin")
                    if let update = self.latest { self.defaults.set(["tag":update.tag,"page":update.releaseURL.absoluteString,"download":update.downloadURL.absoluteString],forKey: "updates.latest") } else { self.defaults.removeObject(forKey: "updates.latest") }
                    self.checking = false
                    self.defaults.set(Date().timeIntervalSince1970,forKey: "updates.lastChecked")
                    self.status = self.latest.map { "发现新版本 \($0.version)" } ?? "当前已是最新版本"
                    self.onChange?(); if let update = self.latest { self.notify(update) }
                } catch { if index == 0 { self.fetchSource(index: 1); return }; self.checking = false; self.status = "暂时无法检查更新，请检查网络后重试。"; self.onChange?() }
            }
        }; task?.resume()
    }
    func authorizeNotifications() {
        let center = UNUserNotificationCenter.current(); center.delegate = self
        center.requestAuthorization(options: [.alert,.sound,.badge]) { [weak self] granted,_ in
            DispatchQueue.main.async { guard let self = self else { return }; self.status = granted ? "系统通知已允许" : "系统未允许通知，仍会在应用内提示更新。"; self.onChange?(); if granted, let update = self.latest { self.notify(update) } }
        }
    }
    private func notify(_ update: GlassAvailableUpdate) {
        guard notifications, defaults.string(forKey: "updates.lastNotified") != update.version else { return }
        let center = UNUserNotificationCenter.current(); center.delegate = self
        center.getNotificationSettings { [weak self] settings in
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
            DispatchQueue.main.async {
                guard let self = self, !self.stopped, self.notifications, self.latest?.version == update.version, self.defaults.string(forKey: "updates.lastNotified") != update.version, self.pendingNotification != update.version else { return }
                self.pendingNotification = update.version
                let content = UNMutableNotificationContent(); content.title = "GlassText \(update.version) 可更新"; content.body = "发现新版本，点击查看下载与更新说明。"; content.userInfo = ["tag":update.tag]
                center.add(UNNotificationRequest(identifier: "glasstext-update-"+update.version,content: content,trigger: nil)) { [weak self] error in
                    DispatchQueue.main.async { if error == nil { self?.defaults.set(update.version,forKey: "updates.lastNotified") }; self?.pendingNotification = nil }
                }
            }
        }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) { completionHandler([.banner,.list]) }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let value = response.notification.request.content.userInfo["tag"] as? String
        if let value = value, GlassRelease.version(value) != nil, let url = URL(string: GlassRelease.repository+"/releases/tag/"+value) { DispatchQueue.main.async { NSWorkspace.shared.open(url) } }; completionHandler()
    }
}

extension App {
    func startUpdateChecks() {
        guard !testing else { return }
        let service = GlassUpdateService(defaults: defaults,version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0")
        updateService = service; service.onChange = { [weak self] in DispatchQueue.main.async { self?.refreshUpdateUI() } }; refreshUpdateUI(); service.start()
    }
    func refreshUpdateUI() {
        guard let service = updateService else { return }
        autoUpdateBox.state = service.automatic ? .on : .off; updateNotifyBox.state = service.notifications ? .on : .off
        updateCheckButton.isEnabled = !service.checking
        var text = "当前版本：\(service.currentVersion) · \(service.status)"
        if let date = service.lastChecked { text += "\n上次成功检查："+DateFormatter.localizedString(from: date,dateStyle: .short,timeStyle: .short) }
        updateStatusLabel.stringValue = text; updateDownloadButton.isHidden = service.latest == nil
        panel.title = service.latest.map { "透明文字 · 新版本 \($0.version) 可用" } ?? "透明文字"
        NSApp.dockTile.badgeLabel = service.latest == nil ? nil : "更新"
    }
    @objc func checkUpdates() { showPreferences(); updateService?.check(manual: true) }
    @objc func changeUpdatePreferences() { let automatic = autoUpdateBox.state == .on, notifications = updateNotifyBox.state == .on; updateService?.automatic = automatic; updateService?.notifications = notifications }
    @objc func allowUpdateNotifications() { updateService?.authorizeNotifications() }
    @objc func downloadUpdate() { if let url = updateService?.latest?.downloadURL { NSWorkspace.shared.open(url) } }
    @objc func updateHistory() { NSWorkspace.shared.open(URL(string: GlassRelease.repository+"/releases")!) }
}
