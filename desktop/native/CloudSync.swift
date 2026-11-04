// CloudKit 接入只传输不可变修改与附件。同步游标由 Node 的本机事务确认后持久化。
import Foundation
import CloudKit
import Security
import CryptoKit

indirect enum JSONValue: Codable, Sendable, Equatable {
    case object([String: JSONValue]), array([JSONValue]), string(String), number(Double), bool(Bool), null
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let value = try? c.decode(Bool.self) { self = .bool(value) }
        else if let value = try? c.decode(String.self) { self = .string(value) }
        else if let value = try? c.decode(Double.self) { self = .number(value) }
        else if let value = try? c.decode([String: JSONValue].self) { self = .object(value) }
        else { self = .array(try c.decode([JSONValue].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .object(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .bool(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
    var object: [String: JSONValue]? { if case .object(let value) = self { return value }; return nil }
    var string: String? { if case .string(let value) = self { return value }; return nil }
}
struct Asset: Codable, Sendable { let hash: String; let path: String }
struct Request: Decodable, Sendable {
    let command: String
    let container: String
    let root: String
    var revisions: [JSONValue]?
    var assets: [Asset]?
    var state: CKSyncEngine.State.Serialization?
    var accountId: String?
}
struct Response: Encodable, Sendable {
    var available = false
    var accountId: String?
    var message: String?
    var revisions: [JSONValue] = []
    var assets: [Asset] = []
    var savedIds: [String] = []
    var savedAssets: [String] = []
    var state: CKSyncEngine.State.Serialization?
    var error: String?
    var fatal = false
}
struct SyncFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

actor CloudSync: CKSyncEngineDelegate {
    let request: Request
    let container: CKContainer
    let zone = CKRecordZone.ID(zoneName: "ShuanWorkspace")
    var output = Response()
    var records: [CKRecord.ID: CKRecord] = [:]
    var receivedAssets: [String: Asset] = [:]
    var engine: CKSyncEngine?
    init(_ request: Request) { self.request = request; self.container = CKContainer(identifier: request.container) }

    func run() async throws -> Response {
        guard try await container.accountStatus() == .available else {
            output.message = "请在系统设置登录 iCloud；本机内容可继续使用"
            return output
        }
        let account = try await container.userRecordID().recordName
        output.available = true; output.accountId = account
        if request.command == "account" { return output }
        guard request.command == "sync", request.accountId == account else { throw SyncFailure(message: "Apple 账号已变化，未开始上传") }
        var configuration = CKSyncEngine.Configuration(database: container.privateCloudDatabase, stateSerialization: request.state, delegate: self)
        // Electron manages the background schedule. A short-lived helper returns one atomic inbox.
        configuration.automaticallySync = false
        let engine = CKSyncEngine(configuration)
        self.engine = engine
        try await engine.fetchChanges()
        if let error = output.error { throw SyncFailure(message: error) }
        if request.state == nil { engine.state.add(pendingDatabaseChanges: [.saveZone(CKRecordZone(zoneID: zone))]) }
        for asset in request.assets ?? [] {
            let id = CKRecord.ID(recordName: "asset-" + asset.hash, zoneID: zone)
            let record = CKRecord(recordType: "ShuanAsset", recordID: id)
            record["hash"] = asset.hash as CKRecordValue
            record["bytes"] = CKAsset(fileURL: URL(fileURLWithPath: asset.path))
            records[id] = record
            engine.state.add(pendingRecordZoneChanges: [.saveRecord(id)])
        }
        try await engine.sendChanges()
        if let error = output.error { throw SyncFailure(message: error) }
        // Do not publish references until all this batch's attachments have been acknowledged.
        let requiredAssets = Set((request.assets ?? []).map(\.hash))
        guard requiredAssets.isSubset(of: Set(output.savedAssets)) else { throw SyncFailure(message: "部分附件尚未上传，修改记录等待下次同步") }
        let staging = URL(fileURLWithPath: request.root).appendingPathComponent("cloud-staging", isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        for revision in request.revisions ?? [] {
            guard let id = revision.object?["id"]?.string, UUID(uuidString: id) != nil else { throw SyncFailure(message: "修改记录 ID 无效") }
            let payload = staging.appendingPathComponent(id)
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            try encoder.encode(revision).write(to: payload, options: .atomic)
            let recordID = CKRecord.ID(recordName: "revision-" + id, zoneID: zone)
            let record = CKRecord(recordType: "ShuanRevision", recordID: recordID)
            record["payload"] = CKAsset(fileURL: payload)
            records[recordID] = record
            engine.state.add(pendingRecordZoneChanges: [.saveRecord(recordID)])
        }
        try await engine.sendChanges()
        try await engine.fetchChanges()
        if let error = output.error { throw SyncFailure(message: error) }
        // CloudKit may deliver a revision before an unchanged asset. Fetch missing references explicitly.
        for revision in output.revisions { try await ensureAssets(in: revision, depth: 0) }
        guard try await container.userRecordID().recordName == account else { throw SyncFailure(message: "同步期间 Apple 账号已变化，未接收数据") }
        output.assets = Array(receivedAssets.values)
        return output
    }

    func nextRecordZoneChangeBatch(_ context: CKSyncEngine.SendChangesContext, syncEngine: CKSyncEngine) async -> CKSyncEngine.RecordZoneChangeBatch? {
        let pending = syncEngine.state.pendingRecordZoneChanges.filter { context.options.scope.contains($0) }
        let ready = records
        return await CKSyncEngine.RecordZoneChangeBatch(pendingChanges: pending) { id in
            guard let record = ready[id] else { syncEngine.state.remove(pendingRecordZoneChanges: [.saveRecord(id)]); return nil }
            return record
        }
    }

    func handleEvent(_ event: CKSyncEngine.Event, syncEngine: CKSyncEngine) async {
        do {
            switch event {
            case .stateUpdate(let change): output.state = change.stateSerialization
            case .accountChange(let change):
                switch change.changeType {
                case .signIn(let user): if user.recordName != request.accountId { output.error = "Apple 账号已变化，已暂停同步" }
                case .signOut, .switchAccounts: output.error = "Apple 账号已变化，已暂停同步"
                @unknown default: output.error = "无法确认当前 Apple 账号"
                }
            case .fetchedRecordZoneChanges(let changes):
                if !changes.deletions.isEmpty { output.error = "云端同步记录被删除，已暂停同步；本机内容保留" }
                for change in changes.modifications { try receive(change.record) }
            case .fetchedDatabaseChanges(let changes):
                if changes.deletions.contains(where: { $0.zoneID == zone }) { output.error = "云端同步空间被删除，已暂停同步；本机内容保留" }
            case .sentRecordZoneChanges(let changes):
                for record in changes.savedRecords { acknowledge(record) }
                for failure in changes.failedRecordSaves {
                    if failure.error.code == .serverRecordChanged, let server = failure.error.serverRecord {
                        // Immutable record IDs make a retry safe only when the content is identical.
                        if try matches(server, failure.record) { acknowledge(server); syncEngine.state.remove(pendingRecordZoneChanges: [.saveRecord(server.recordID)]) }
                        else { output.error = "云端记录 ID 冲突，未覆盖已有数据" }
                    } else { output.error = failure.error.localizedDescription }
                }
            case .sentDatabaseChanges(let changes):
                if let failure = changes.failedZoneSaves.first { output.error = failure.error.localizedDescription }
            default: break
            }
        } catch { output.error = error.localizedDescription }
    }

    func acknowledge(_ record: CKRecord) {
        let name = record.recordID.recordName
        if name.hasPrefix("revision-") { output.savedIds.append(String(name.dropFirst(9))) }
        else if name.hasPrefix("asset-") { output.savedAssets.append(String(name.dropFirst(6))) }
        records[record.recordID] = nil
    }
    func matches(_ server: CKRecord, _ local: CKRecord) throws -> Bool {
        let field = server.recordType == "ShuanRevision" ? "payload" : "bytes"
        guard server.recordType == local.recordType, let left = (server[field] as? CKAsset)?.fileURL, let right = (local[field] as? CKAsset)?.fileURL else { return false }
        let leftData = try Data(contentsOf: left), rightData = try Data(contentsOf: right)
        if field == "payload" {
            return try JSONDecoder().decode(JSONValue.self, from: leftData) == JSONDecoder().decode(JSONValue.self, from: rightData)
        }
        return leftData == rightData
    }
    func receive(_ record: CKRecord) throws {
        guard record.recordID.zoneID == zone else { return }
        if record.recordType == "ShuanRevision" {
            guard let file = (record["payload"] as? CKAsset)?.fileURL else { throw SyncFailure(message: "云端修改记录缺少正文") }
            let revision = try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: file))
            guard record.recordID.recordName == "revision-" + (revision.object?["id"]?.string ?? "") else { throw SyncFailure(message: "云端修改记录 ID 不匹配") }
            output.revisions.append(revision)
        } else if record.recordType == "ShuanAsset" {
            guard let digest = record["hash"] as? String, digest.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil, record.recordID.recordName == "asset-" + digest, let file = (record["bytes"] as? CKAsset)?.fileURL else { throw SyncFailure(message: "云端附件格式错误") }
            let data = try Data(contentsOf: file)
            let actual = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
            guard actual == digest else { throw SyncFailure(message: "云端附件校验失败") }
            let directory = URL(fileURLWithPath: request.root).appendingPathComponent("cloud-inbox", isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let destination = directory.appendingPathComponent(digest)
            try data.write(to: destination, options: .atomic)
            receivedAssets[digest] = Asset(hash: digest, path: destination.path)
        } else { throw SyncFailure(message: "云端出现未知记录类型，未修改本机数据") }
    }
    func ensureAssets(in value: JSONValue, depth: Int) async throws {
        guard depth < 32 else { throw SyncFailure(message: "附件引用层数过多") }
        switch value {
        case .object(let object):
            if let digest = object["$shuanAsset"]?.string {
                guard digest.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw SyncFailure(message: "附件摘要无效") }
                let local = URL(fileURLWithPath: request.root).appendingPathComponent("assets").appendingPathComponent(digest)
                if !FileManager.default.fileExists(atPath: local.path), receivedAssets[digest] == nil {
                    let record = try await container.privateCloudDatabase.record(for: CKRecord.ID(recordName: "asset-" + digest, zoneID: zone))
                    try receive(record)
                }
                if object["encoding"]?.string == "json" {
                    let path = receivedAssets[digest]?.path ?? local.path
                    try await ensureAssets(in: JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: URL(fileURLWithPath: path))), depth: depth + 1)
                }
            } else { for child in object.values { try await ensureAssets(in: child, depth: depth + 1) } }
        case .array(let array): for child in array { try await ensureAssets(in: child, depth: depth + 1) }
        default: break
        }
    }
}

func hasCloudEntitlement(_ identifier: String) -> Bool {
    var code: SecCode?
    guard SecCodeCopySelf([], &code) == errSecSuccess, let code else { return false }
    var staticCode: SecStaticCode?
    guard SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode else { return false }
    var info: CFDictionary?
    guard SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
          let dictionary = info as? [String: Any], let entitlements = dictionary[kSecCodeInfoEntitlementsDict as String] as? [String: Any],
          let containers = entitlements["com.apple.developer.icloud-container-identifiers"] as? [String] else { return false }
    return containers.contains(identifier)
}

@main struct Main {
    static func main() async {
        var response = Response()
        do {
            let request = try JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
            if !hasCloudEntitlement(request.container) { response.message = "此版本尚未配置 iCloud 权限；可继续离线使用" }
            else { response = try await CloudSync(request).run() }
        } catch { response.fatal = true; response.message = error.localizedDescription }
        do { try FileHandle.standardOutput.write(contentsOf: JSONEncoder().encode(response)) }
        catch { FileHandle.standardError.write(Data(error.localizedDescription.utf8)); exit(1) }
    }
}
