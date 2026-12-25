import Foundation

func updateChecks() {
    precondition(GlassRelease.compare("v0.6.10","0.6.9") == 1)
    precondition(GlassRelease.compare("1.0.0","0.99.99") == 1)
    precondition(GlassRelease.compare("0.6.9","v0.6.9") == 0)
    for value in ["0.6","v0.6.9-beta","0.6.09","9007199254740992.0.0","9999999999999999999999.0.0"] { precondition(GlassRelease.version(value) == nil) }
    func release(_ tag: String = "v0.6.10", draft: Bool = false, prerelease: Bool = false, page: String? = nil, assets: Bool = true) -> GlassRelease {
        let v = tag.hasPrefix("v") ? String(tag.dropFirst()) : tag
        let names = ["GlassText-macOS.zip","GlassText-Windows-\(v)-x64.zip"]
        return GlassRelease(tag_name: tag,html_url: page ?? GlassRelease.repository+"/releases/tag/"+tag,draft: draft,prerelease: prerelease,assets: assets ? names.map { GlassRelease.Asset(name: $0,browser_download_url: GlassRelease.repository+"/releases/download/"+tag+"/"+$0,size: 123,state: "uploaded") } : [])
    }
    for platform in ["darwin","win32"] { precondition((try! release().newer(than: "0.6.9",platform: platform))?.version == "0.6.10") }
    precondition((try! release("v0.6.9").newer(than: "0.6.9",platform: "darwin")) == nil)
    precondition((try! release("v0.6.8").newer(than: "0.6.9",platform: "darwin")) == nil)
    for value in [release(draft: true),release(prerelease: true),release(page: "https://example.com/"),release(assets: false)] {
        do { _ = try value.newer(than: "0.6.9",platform: "darwin"); preconditionFailure("Untrusted or incomplete update accepted") } catch {}
    }
    print("PASS: update version ordering, stable release policy, trusted URLs and platform assets")
}
