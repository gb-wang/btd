import Foundation

/// Bytes stay in the local database until an idempotent upload is acknowledged.
public struct PendingAttachment: Codable, Sendable, Identifiable {
    public var id: String
    public var taskId: String
    public var attachment: BtdAttachment
    public var data: Data
    public init(taskId: String, name: String, contentType: String, data: Data) throws {
        guard data.count <= 25 * 1024 * 1024, !name.isEmpty else { throw BtdError.rejected("Attachments must be at most 25 MB.") }
        id = UUID().uuidString.lowercased(); self.taskId = taskId; self.data = data
        attachment = BtdAttachment(id: -Int.random(in: 1...Int(Int32.max)), name: name,
                                   path: "local:" + id, size: Double(data.count), type: contentType)
    }
}
