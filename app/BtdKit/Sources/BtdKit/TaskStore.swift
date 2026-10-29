import Foundation
import GRDB

public enum MutationKind: String, Codable, Sendable { case create, update, delete, restore, link, unlink }

public struct PendingMutation: Codable, Sendable, Identifiable {
    public var id: String
    public var kind: MutationKind
    public var taskId: String
    public var parentId: String?
    public var base: BtdTask?
    public var desired: BtdTask?
    public var editedAt: [String: Date]
    public var sent: Bool
    public init(kind: MutationKind, task: BtdTask, base: BtdTask? = nil, parentId: String? = nil) throws {
        id = UUID().uuidString.lowercased(); self.kind = kind; taskId = task.id; self.parentId = parentId
        self.base = base; desired = task; sent = false
        let keys = try base.map { Array(try TaskMerge.changed($0, task).keys) } ?? TaskMerge.fields
        editedAt = Dictionary(uniqueKeysWithValues: keys.map { ($0, task.updatedAt) })
    }
}

public struct TaskEvent: Codable, Equatable, Sendable, Identifiable {
    public var id: String = UUID().uuidString
    public var taskId: String
    public var from: BtdStage?
    public var to: BtdStage
    public var at: Date
}

public struct TaskHistoryEntry: Codable, Sendable, Identifiable {
    public var id: String = UUID().uuidString
    public var taskId: String
    public var at: Date
    public var reason: String
    public var snapshot: BtdTask?
    public var losses: [TaskMerge.Loss]
}

public struct TaskQuery: Sendable {
    public enum Archive: Sendable { case active, done, deleted, all }
    public var archive: Archive = .active
    public var stage: BtdStage?
    public var tag: String?
    public var search = ""
    public var recordedFrom: Date?
    public var recordedTo: Date?
    public var quadrant: Int?
    public init() {}
    public func matches(_ task: BtdTask, at now: Date) -> Bool {
        switch archive {
        case .active: if !task.isActive { return false }
        case .done: if task.archivedAt == nil || task.deletedAt != nil { return false }
        case .deleted: if task.deletedAt == nil { return false }
        case .all: break
        }
        if let stage, task.stage != stage { return false }
        if let tag, !task.tags.contains(tag) { return false }
        if !search.isEmpty, !(task.title + " " + task.notes + " " + task.tags.joined(separator: " ")).localizedCaseInsensitiveContains(search) { return false }
        if let recordedFrom, task.recordedAt < recordedFrom { return false }
        if let recordedTo, task.recordedAt >= recordedTo { return false }
        if let quadrant {
            let urgent = task.urgency(at: now) > 0, important = task.importance > 0
            let value = urgent ? (important ? 0 : 2) : (important ? 1 : 3)
            if value != quadrant || task.stage == .done { return false }
        }
        return true
    }
}

/// Local snapshots and outbox changes commit together on GRDB’s serialized queue.
/// UI writes and the background sync worker share this transaction boundary.
public final class TaskStore: Sendable {
    private let queue: DatabaseQueue
    public init(path: String = ":memory:") throws {
        queue = try DatabaseQueue(path: path)
        var migrator = DatabaseMigrator()
        migrator.registerMigration("btd1") { db in
            try db.execute(sql: """
                CREATE TABLE tasks (id TEXT PRIMARY KEY, serverId INTEGER, snapshot BLOB NOT NULL, remote BLOB);
                CREATE UNIQUE INDEX tasks_server_id ON tasks(serverId) WHERE serverId IS NOT NULL;
                CREATE TABLE outbox (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, taskId TEXT NOT NULL, payload BLOB NOT NULL);
                CREATE INDEX outbox_task ON outbox(taskId);
                CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE history (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, payload BLOB NOT NULL);
                CREATE TABLE events (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, payload BLOB NOT NULL);
                CREATE TABLE tags (taskId TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, name TEXT NOT NULL, PRIMARY KEY(taskId, name));
                CREATE TABLE links (childId TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, parentId TEXT NOT NULL, PRIMARY KEY(childId, parentId));
                CREATE TABLE attachments (taskId TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, id INTEGER NOT NULL, payload BLOB NOT NULL, PRIMARY KEY(taskId,id));
                """)
        }
        migrator.registerMigration("auditSync") { db in
            try db.execute(sql: "ALTER TABLE events ADD COLUMN synced INTEGER NOT NULL DEFAULT 0; ALTER TABLE history ADD COLUMN synced INTEGER NOT NULL DEFAULT 0;")
        }
        migrator.registerMigration("fileUploads") { db in
            try db.execute(sql: "CREATE TABLE fileUploads(id TEXT PRIMARY KEY,taskId TEXT NOT NULL,payload BLOB NOT NULL)")
        }
        migrator.registerMigration("fileCache") { db in
            try db.execute(sql: "CREATE TABLE IF NOT EXISTS fileCache(id INTEGER PRIMARY KEY,bytes BLOB NOT NULL)")
        }
        try migrator.migrate(queue)
    }
    public func tasks(_ query: TaskQuery = TaskQuery(), at now: Date = .now) throws -> [BtdTask] {
        try queue.read { db in
            try all(db).filter { query.matches($0, at: now) }.sorted {
                if $0.urgency(at: now) != $1.urgency(at: now) { return $0.urgency(at: now) > $1.urgency(at: now) }
                if $0.importance != $1.importance { return $0.importance > $1.importance }
                if $0.due != $1.due { return ($0.due ?? "9999") < ($1.due ?? "9999") }
                if $0.recordedAt != $1.recordedAt { return $0.recordedAt > $1.recordedAt }
                return $0.id < $1.id
            }
        }
    }
    public func task(_ id: String) throws -> BtdTask? { try queue.read { try load(id, $0) } }
    public func pending() throws -> [PendingMutation] { try queue.read { try pending($0) } }
    public var pendingCount: Int { get throws { try queue.read { try Int.fetchOne($0, sql: "SELECT count(*) FROM outbox") ?? 0 } } }
    public func metadata(_ key: String) throws -> String? { try queue.read { try String.fetchOne($0, sql: "SELECT value FROM metadata WHERE key = ?", arguments: [key]) } }
    public func setMetadata(_ key: String, _ value: String?) throws { try queue.write { try metadata(key, value, $0) } }
    /// Legacy account-local attention retained for migration and immediate feed projection.
    /// Explicit editor openings now also persist synced priority fields on the task.
    public func taskOpenDates() throws -> [String: Date] {
        try queue.read { db in
            let rows = try Row.fetchAll(db, sql: "SELECT key, value FROM metadata WHERE key LIKE 'dashboard.opened.%'")
            var result: [String: Date] = [:]
            for row in rows {
                let key: String = row["key"], value: String = row["value"]
                let reference = value.hasPrefix("ref:")
                guard let seconds = Double(reference ? String(value.dropFirst(4)) : value), seconds.isFinite else { continue }
                result[String(key.dropFirst("dashboard.opened.".count))] = reference
                    ? Date(timeIntervalSinceReferenceDate: seconds) : Date(timeIntervalSince1970: seconds)
            }
            return result
        }
    }
    public func recordTaskOpened(_ id: String, at date: Date = .now) throws {
        try queue.write { db in
            guard let before = try load(id, db) else { throw BtdError.missingTask }
            var task = before
            let canonical = BtdJSON.date(BtdJSON.instant(date))!
            task.lastOpenedAt = max(before.lastOpenedAt ?? .distantPast, canonical)
            task.priorityScore = DashboardFeed.rank([task], at: max(date, task.lastOpenedAt!)).first?.score ?? 0
            task.priorityCalculatedAt = canonical
            try metadata("dashboard.opened." + id, "ref:" + String(date.timeIntervalSinceReferenceDate), db)
            // Derived fields queue normally, while the content edit timestamp stays intact.
            try saveLocal(task, before: before, kind: .update, db: db)
        }
    }
    /// Persist derived scores only when their value or migrated attention changes.
    /// The transaction also coalesces with unsent captures/edits in the durable outbox.
    @discardableResult public func refreshPriorityScores(at date: Date = .now, calendar: Calendar = .current) throws -> Int {
        try queue.write { db in
            let tasks = try all(db)
            let rows = try Row.fetchAll(db, sql: "SELECT key,value FROM metadata WHERE key LIKE 'dashboard.opened.%'")
            var legacy: [String: Date] = [:]
            for row in rows {
                let key: String = row["key"], value: String = row["value"]
                let reference = value.hasPrefix("ref:")
                guard let value = Double(reference ? String(value.dropFirst(4)) : value), value.isFinite else { continue }
                legacy[String(key.dropFirst("dashboard.opened.".count))] = reference ? Date(timeIntervalSinceReferenceDate: value) : Date(timeIntervalSince1970: value)
            }
            let canonical = BtdJSON.date(BtdJSON.instant(date))!
            let scores = Dictionary(uniqueKeysWithValues: DashboardFeed.rank(tasks, openedAt: legacy, at: date, calendar: calendar).map { ($0.id, $0.score) })
            var changed = 0
            for before in tasks where before.deletedAt == nil {
                var task = before
                let opened = [before.lastOpenedAt, legacy[before.id].flatMap { $0 <= date ? $0 : nil }].compactMap { $0 }.max()
                task.lastOpenedAt = opened.flatMap { BtdJSON.date(BtdJSON.instant($0)) }
                task.priorityScore = scores[before.id] ?? 0
                guard task.priorityScore != before.priorityScore || task.lastOpenedAt != before.lastOpenedAt else { continue }
                task.priorityCalculatedAt = canonical
                try saveLocal(task, before: before, kind: .update, db: db)
                changed += 1
            }
            return changed
        }
    }
    public func history(for id: String? = nil) throws -> [TaskHistoryEntry] {
        try queue.read { db in
            let sql = "SELECT payload FROM history" + (id == nil ? "" : " WHERE taskId = ?")
            let args: StatementArguments = id.map { [$0] } ?? []
            return try Data.fetchAll(db, sql: sql, arguments: args).map { try BtdJSON.decoder().decode(TaskHistoryEntry.self, from: $0) }.sorted { $0.at > $1.at }
        }
    }
    public func events() throws -> [TaskEvent] {
        try queue.read { db in try Data.fetchAll(db, sql: "SELECT payload FROM events").map { try BtdJSON.decoder().decode(TaskEvent.self, from: $0) } }
    }
    public func pendingFiles() throws -> [PendingAttachment] {
        try queue.read { db in try Data.fetchAll(db, sql: "SELECT payload FROM fileUploads ORDER BY rowid").map { try BtdJSON.decoder().decode(PendingAttachment.self, from: $0) } }
    }
    public func completeUpload(_ file: PendingAttachment, remote: BtdAttachment) throws {
        try queue.write { db in
            if var task = try load(file.taskId, db) {
                task.attachments = task.attachments.map { $0.id == file.attachment.id ? remote : $0 }
                try save(task, db)
            }
            for var mutation in try pending(db) where mutation.taskId == file.taskId {
                if var desired = mutation.desired {
                    desired.attachments = desired.attachments.map { $0.id == file.attachment.id ? remote : $0 }
                    mutation.desired = desired; try enqueue(mutation, db)
                }
            }
            try db.execute(sql: "INSERT OR REPLACE INTO fileCache VALUES (?,?)", arguments: [remote.id,file.data])
            try db.execute(sql: "DELETE FROM fileUploads WHERE id=?", arguments: [file.id])
        }
    }
    public func localFile(_ attachment: BtdAttachment) throws -> Data? {
        if let local = try pendingFiles().first(where: { $0.attachment.id == attachment.id }) { return local.data }
        return try queue.read { db in try Data.fetchOne(db, sql: "SELECT bytes FROM fileCache WHERE id=?", arguments: [attachment.id]) }
    }
    public func cacheFile(_ data: Data, for attachment: BtdAttachment) throws {
        try queue.write { db in try db.execute(sql: "INSERT OR REPLACE INTO fileCache VALUES (?,?)", arguments: [attachment.id,data]) }
    }
    public func pendingAudit() throws -> (events: [TaskEvent], history: [TaskHistoryEntry]) {
        try queue.read { db in
            let encoder = BtdJSON.encoder(), decoder = BtdJSON.decoder()
            var bytes = try encoder.encode(AuditUpload.body(events: [], history: [])).count
            var events: [TaskEvent] = [], history: [TaskHistoryEntry] = []
            for data in try Data.fetchAll(db, sql: "SELECT payload FROM events WHERE synced=0 AND taskId IN (SELECT id FROM tasks) ORDER BY rowid LIMIT 500") {
                let event = try decoder.decode(TaskEvent.self, from: data)
                let size = try encoder.encode(event).count + (events.isEmpty ? 0 : 1)
                if bytes + size > AuditUpload.targetBytes && !events.isEmpty { break }
                events.append(event); bytes += size
            }
            for data in try Data.fetchAll(db, sql: "SELECT payload FROM history WHERE synced=0 AND taskId IN (SELECT id FROM tasks) ORDER BY rowid LIMIT 500") {
                let entry = try decoder.decode(TaskHistoryEntry.self, from: data)
                let size = try encoder.encode(AuditUpload.historyValue(entry)).count + (history.isEmpty ? 0 : 1)
                if bytes + size > AuditUpload.targetBytes && (!events.isEmpty || !history.isEmpty) { break }
                history.append(entry); bytes += size
            }
            return (events, history)
        }
    }
    public func acknowledgeAudit(events: [TaskEvent], history: [TaskHistoryEntry]) throws {
        try queue.write { db in
            for item in events { try db.execute(sql: "UPDATE events SET synced=1 WHERE id=?", arguments: [item.id]) }
            for item in history { try db.execute(sql: "UPDATE history SET synced=1 WHERE id=?", arguments: [item.id]) }
        }
    }
    public func applyAudit(_ page: AuditPage) throws {
        try queue.write { db in
            for event in page.events { try db.execute(sql: "INSERT OR IGNORE INTO events(id,taskId,payload,synced) VALUES (?,?,?,1)", arguments: [event.id,event.taskId,try BtdJSON.encoder().encode(event)]) }
            for item in page.history { try db.execute(sql: "INSERT OR IGNORE INTO history(id,taskId,payload,synced) VALUES (?,?,?,1)", arguments: [item.id,item.taskId,try BtdJSON.encoder().encode(item)]) }
            try metadata("auditCursor", String(page.cursor), db)
        }
    }
    @discardableResult public func create(_ task: BtdTask, parent: String? = nil, child: String? = nil) throws -> BtdTask {
        try queue.write { db in
            guard try load(task.id, db) == nil else { throw BtdError.rejected("A task with this identifier already exists.") }
            try saveLocal(try task.validated(), before: nil, kind: .create, db: db)
            if let parent { try link(child: task.id, parent: parent, remove: false, db: db) }
            if let child { try link(child: child, parent: task.id, remove: false, db: db) }
        }
        return task
    }
    public func edit(_ desired: BtdTask, basedOn base: BtdTask? = nil, at now: Date = .now) throws {
        try queue.write { db in try edit(desired, basedOn: base, at: now, db: db) }
    }
    /// Field edits and parent link diffs commit together; cancelling an editor never calls this.
    public func editDraft(_ desired: BtdTask, basedOn base: BtdTask, files: [PendingAttachment] = [], at now: Date = .now) throws {
        try queue.write { db in
            guard let current = try load(desired.id, db) else { throw BtdError.missingTask }
            var fields = desired, baseline = base
            fields.stage = current.stage; baseline.stage = current.stage
            for file in files where desired.attachments.contains(file.attachment) {
                guard file.taskId == desired.id else { throw BtdError.invalidTask }
                try db.execute(sql: "INSERT INTO fileUploads(id,taskId,payload) VALUES (?,?,?)", arguments: [file.id,file.taskId,try BtdJSON.encoder().encode(file)])
            }
            try edit(fields, basedOn: baseline, at: now, db: db)
            let added = Set(desired.parentIds).subtracting(base.parentIds)
            let removed = Set(base.parentIds).subtracting(desired.parentIds)
            for parent in removed { try link(child: desired.id, parent: parent, remove: true, db: db) }
            for parent in added { try link(child: desired.id, parent: parent, remove: false, db: db) }
        }
    }
    private func edit(_ desired: BtdTask, basedOn base: BtdTask?, at now: Date, db: Database) throws {
        guard let before = try load(desired.id, db) else { throw BtdError.missingTask }
        var task = try desired.validated(); task.updatedAt = now
        task.priorityScore = before.priorityScore
        task.priorityCalculatedAt = before.priorityCalculatedAt
        task.lastOpenedAt = before.lastOpenedAt
        if let base {
            let stamps = Dictionary(uniqueKeysWithValues: try TaskMerge.changed(base, task).keys.map { ($0, now) })
            let result = try TaskMerge.merge(base: base, local: task, remote: before, editedAt: stamps)
            if !result.losses.isEmpty { try history(TaskHistoryEntry(taskId: task.id, at: now, reason: "Edited while open", snapshot: before, losses: result.losses), db) }
            task = result.task
        }
        if task.stage != before.stage { task.moveLifecycle(at: now) }
        if try TaskMerge.changed(before, task).isEmpty { return }
        try saveLocal(task, before: before, kind: .update, db: db)
    }
    /// Completion and a repeat successor are a single local transaction with stable queued ids.
    public func move(_ id: String, to stage: BtdStage, completeChildren: Bool = false, at now: Date = .now) throws {
        try queue.write { db in
            guard var task = try load(id, db) else { throw BtdError.missingTask }
            if completeChildren && stage == .done {
                for child in try descendants(id, db) where child.stage != .done && child.isActive { try move(child, to: .done, at: now, db: db) }
            }
            task = try load(id, db) ?? task
            try move(task, to: stage, at: now, db: db)
        }
    }
    public func descendants(_ id: String) throws -> [BtdTask] { try queue.read { try descendants(id, $0) } }
    public func delete(_ id: String, at now: Date = .now) throws {
        try queue.write { db in
            guard var task = try load(id, db) else { throw BtdError.missingTask }
            guard task.deletedAt == nil else { return }
            let before = task; task.deletedAt = now; task.updatedAt = now
            try saveLocal(task, before: before, kind: .delete, db: db)
        }
    }
    public func restore(_ id: String, at now: Date = .now) throws {
        try queue.write { db in
            guard var task = try load(id, db) else { throw BtdError.missingTask }
            guard task.deletedAt != nil else { return }
            let before = task; task.deletedAt = nil; task.updatedAt = now
            try saveLocal(task, before: before, kind: .restore, db: db)
        }
    }
    public func link(child: String, parent: String, remove: Bool = false) throws {
        try queue.write { db in try link(child: child, parent: parent, remove: remove, db: db) }
    }
    private func link(child: String, parent: String, remove: Bool, db: Database) throws {
            guard var task = try load(child, db), let parentTask = try load(parent, db), task.deletedAt == nil, parentTask.deletedAt == nil else { throw BtdError.missingTask }
            let links = try all(db).flatMap { task in task.parentIds.map { (child: task.id, parent: $0) } }
            if !remove && TaskGrammar.wouldCycle(child: child, parent: parent, links: links) { throw BtdError.cycle }
            if task.parentIds.contains(parent) == !remove { return }
            let before = task
            task.parentIds.removeAll { $0 == parent }
            if !remove { task.parentIds.append(parent) }
            task.updatedAt = .now
            try save(task, db)
            try enqueue(PendingMutation(kind: remove ? .unlink : .link, task: task, base: before, parentId: parent), db)
    }
    /// Explicit recovery for a purged task: preserve its history and give its offline version a new identity.
    public func recoverMissingTask() throws {
        guard let id = try metadata("missingRemote") else { return }
        try queue.write { db in
            guard let old = try load(id, db) else { return }
            var copy = BtdTask(title: old.title)
            copy.notes = old.notes; copy.stage = old.stage; copy.importance = old.importance
            copy.due = old.due; copy.repeat = old.repeat; copy.tags = old.tags
            copy.attachments = old.attachments; copy.finishedAt = old.finishedAt
            try history(TaskHistoryEntry(taskId: id, at: .now, reason: "Recovered as \(copy.id)", snapshot: old, losses: []), db)
            try db.execute(sql: "DELETE FROM outbox WHERE taskId = ?", arguments: [id])
            try db.execute(sql: "DELETE FROM tasks WHERE id = ?", arguments: [id])
            try saveLocal(copy, before: nil, kind: .create, db: db)
            try metadata("missingRemote", nil, db)
        }
    }
    public func markSent(_ mutation: PendingMutation) throws -> PendingMutation {
        var sent = mutation; sent.sent = true
        try queue.write { try enqueue(sent, $0) }
        return sent
    }
    public func acknowledge(_ mutation: PendingMutation, task remote: BtdTask) throws {
        try queue.write { db in
            try db.execute(sql: "DELETE FROM outbox WHERE id = ?", arguments: [mutation.id])
            try reconcile(remote, db)
        }
    }
    public func resolve(_ mutation: PendingMutation, conflict remote: BtdTask, recalculatePriorityAt date: Date? = nil) throws {
        try queue.write { db in
            // A successful legacy create may replay an old reply after the
            // server gains priority support. Repair its metadata as an update
            // against the accepted task, retaining the original task identity.
            guard let base = mutation.base ?? (date != nil && mutation.kind == .create ? mutation.desired : nil),
                  let local = mutation.desired else { throw BtdError.rejected("A create conflicted with an existing identifier. Offline data is preserved.") }
            var result = try TaskMerge.merge(base: base, local: local, remote: remote, editedAt: mutation.editedAt)
            if let date {
                // Force a fresh timestamp so a score-only patch cannot be
                // mistaken for an older calculation, even with clock skew.
                let at = max(date, (remote.priorityCalculatedAt ?? date).addingTimeInterval(0.001),
                             result.task.priorityCalculatedAt ?? date, result.task.lastOpenedAt ?? date)
                let canonical = BtdJSON.date(BtdJSON.instant(at))!
                result.task.priorityCalculatedAt = canonical
                result.task.priorityScore = DashboardFeed.rank([result.task], at: canonical).first?.score ?? 0
            }
            if !result.losses.isEmpty { try history(TaskHistoryEntry(taskId: local.id, at: .now, reason: "Concurrent edit", snapshot: local, losses: result.losses), db) }
            var retry = mutation; retry.id = UUID().uuidString.lowercased(); retry.sent = false; retry.base = remote; retry.desired = result.task
            if date != nil && retry.kind == .create { retry.kind = .update }
            if mutation.kind == .delete || mutation.kind == .restore {
                retry.desired?.deletedAt = local.deletedAt
            }
            try db.execute(sql: "DELETE FROM outbox WHERE id = ?", arguments: [mutation.id])
            // Preserve ordering relative to later edits by reusing the old sequence below.
            try db.execute(sql: "INSERT INTO outbox(sequence,id,taskId,payload) VALUES ((SELECT coalesce(min(sequence),1)-1 FROM outbox),?,?,?)", arguments: [retry.id, retry.taskId, try BtdJSON.encoder().encode(retry)])
            try saveRemote(remote, db)
            try rebuildVisible(remote, db)
        }
    }
    public func apply(_ tasks: [BtdTask], removedIDs: [Int] = [], cursor: Int? = nil, epoch: String? = nil, bootstrap: Bool = false) throws {
        try queue.write { db in
            for task in tasks { _ = try task.validated() }
            if bootstrap {
                let keep = Set(tasks.map(\.id))
                for old in try all(db) where old.serverID != nil && !keep.contains(old.id) {
                    if try pending(db).contains(where: { $0.taskId == old.id }) {
                        try history(TaskHistoryEntry(taskId: old.id, at: .now, reason: "Missing after server restore", snapshot: old, losses: []), db)
                        try metadata("missingRemote", old.id, db)
                    } else { try db.execute(sql: "DELETE FROM tasks WHERE id = ?", arguments: [old.id]) }
                }
            }
            for task in tasks { try reconcile(task, db) }
            for serverID in removedIDs {
                if let id = try String.fetchOne(db, sql: "SELECT id FROM tasks WHERE serverId = ?", arguments: [serverID]) {
                    if try pending(db).contains(where: { $0.taskId == id }) {
                        try history(TaskHistoryEntry(taskId: id, at: .now, reason: "Purged with offline edits", snapshot: load(id, db), losses: []), db)
                        try metadata("missingRemote", id, db)
                    } else { try db.execute(sql: "DELETE FROM tasks WHERE id = ?", arguments: [id]) }
                }
            }
            if let cursor { try metadata("cursor", String(cursor), db) }
            if bootstrap { try metadata("epoch", epoch, db) }
            else if let epoch { try metadata("epoch", epoch, db) }
        }
    }
    /// Demo and fixture data never create an outbox entry or touch the network.
    public func seed(_ tasks: [BtdTask]) throws { try apply(tasks) }

    private func load(_ id: String, _ db: Database) throws -> BtdTask? {
        try Data.fetchOne(db, sql: "SELECT snapshot FROM tasks WHERE id = ?", arguments: [id]).map { try BtdJSON.decoder().decode(BtdTask.self, from: $0) }
    }
    private func all(_ db: Database) throws -> [BtdTask] {
        try Data.fetchAll(db, sql: "SELECT snapshot FROM tasks").map { try BtdJSON.decoder().decode(BtdTask.self, from: $0) }
    }
    private func pending(_ db: Database) throws -> [PendingMutation] {
        try Data.fetchAll(db, sql: "SELECT payload FROM outbox ORDER BY sequence").map { try BtdJSON.decoder().decode(PendingMutation.self, from: $0) }
    }
    private func metadata(_ key: String, _ value: String?, _ db: Database) throws {
        if let value { try db.execute(sql: "INSERT OR REPLACE INTO metadata VALUES (?,?)", arguments: [key,value]) }
        else { try db.execute(sql: "DELETE FROM metadata WHERE key = ?", arguments: [key]) }
    }
    private func save(_ task: BtdTask, _ db: Database) throws {
        try db.execute(sql: "INSERT INTO tasks(id,serverId,snapshot) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET serverId=excluded.serverId,snapshot=excluded.snapshot", arguments: [task.id, task.serverID, try BtdJSON.encoder().encode(task)])
        for table in ["tags","links","attachments"] {
            try db.execute(sql: "DELETE FROM \(table) WHERE \(table == "links" ? "childId" : "taskId") = ?", arguments: [task.id])
        }
        for tag in Set(task.tags) { try db.execute(sql: "INSERT INTO tags VALUES (?,?)", arguments: [task.id,tag]) }
        for parent in Set(task.parentIds) { try db.execute(sql: "INSERT INTO links VALUES (?,?)", arguments: [task.id,parent]) }
        for item in task.attachments { try db.execute(sql: "INSERT INTO attachments VALUES (?,?,?)", arguments: [task.id,item.id,try BtdJSON.encoder().encode(item)]) }
    }
    private func saveRemote(_ remote: BtdTask, _ db: Database) throws {
        if try load(remote.id, db) == nil { try save(remote, db) }
        try db.execute(sql: "UPDATE tasks SET remote=? WHERE id=?", arguments: [try BtdJSON.encoder().encode(remote),remote.id])
    }
    private func enqueue(_ mutation: PendingMutation, _ db: Database) throws {
        try db.execute(sql: "INSERT INTO outbox(id,taskId,payload) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload", arguments: [mutation.id, mutation.taskId, try BtdJSON.encoder().encode(mutation)])
    }
    private func saveLocal(_ task: BtdTask, before: BtdTask?, kind: MutationKind, db: Database) throws {
        try save(task, db)
        if let last = try pending(db).last(where: { $0.taskId == task.id }), !last.sent,
           kind == .update, last.kind == .create || last.kind == .update {
            var updated = last
            for key in try before.map({ Array(try TaskMerge.changed($0, task).keys) }) ?? [] { updated.editedAt[key] = task.updatedAt }
            updated.desired = task
            try enqueue(updated, db)
        } else { try enqueue(PendingMutation(kind: kind, task: task, base: before), db) }
        if before == nil || before?.stage != task.stage {
            let event = TaskEvent(taskId: task.id, from: before?.stage, to: task.stage, at: task.updatedAt)
            try db.execute(sql: "INSERT INTO events(id,taskId,payload) VALUES (?,?,?)", arguments: [event.id,event.taskId,try BtdJSON.encoder().encode(event)])
        }
    }
    private func move(_ original: BtdTask, to stage: BtdStage, at now: Date, db: Database) throws {
        guard original.stage != stage else { return }
        var task = original; task.move(to: stage, at: now)
        if stage == .done, let raw = original.repeat, let rule = RepeatRule.parse(raw, at: now) {
            task.repeat = nil
            if let step = rule.advance(after: original.due ?? LineTasks.dateKey(now)) {
                var next = BtdTask(title: original.title, now: now)
                next.notes = original.notes; next.stage = .todo; next.importance = original.importance
                next.tags = original.tags; next.due = step.due; next.repeat = step.rule.token
                try saveLocal(next, before: nil, kind: .create, db: db)
                for parent in original.parentIds {
                    next.parentIds.append(parent)
                    try enqueue(PendingMutation(kind: .link, task: next, parentId: parent), db)
                }
                try save(next, db)
            }
        }
        try saveLocal(task, before: original, kind: .update, db: db)
    }
    private func descendants(_ id: String, _ db: Database) throws -> [BtdTask] {
        let tasks = try all(db)
        var stack = [id], seen: Set<String> = [id], result: [BtdTask] = []
        while let parent = stack.popLast() {
            for child in tasks where child.parentIds.contains(parent) && seen.insert(child.id).inserted { result.append(child); stack.append(child.id) }
        }
        return result
    }
    private func history(_ entry: TaskHistoryEntry, _ db: Database) throws {
        try db.execute(sql: "INSERT INTO history(id,taskId,payload) VALUES (?,?,?)", arguments: [entry.id,entry.taskId,try BtdJSON.encoder().encode(entry)])
    }
    private func reconcile(_ remote: BtdTask, _ db: Database) throws {
        try saveRemote(remote, db)
        try rebuildVisible(remote, db)
    }
    private func rebuildVisible(_ remote: BtdTask, _ db: Database) throws {
        var visible = remote
        for var mutation in try pending(db).filter({ $0.taskId == remote.id }) {
            if mutation.kind == .link || mutation.kind == .unlink {
                if let parent = mutation.parentId {
                    visible.parentIds.removeAll { $0 == parent }
                    if mutation.kind == .link { visible.parentIds.append(parent) }
                }
                continue
            }
            guard let desired = mutation.desired else { continue }
            if mutation.sent { visible = desired; visible.serverID = remote.serverID; continue }
            if let base = mutation.base {
                let merged = try TaskMerge.merge(base: base, local: desired, remote: visible, editedAt: mutation.editedAt)
                if !merged.losses.isEmpty { try history(TaskHistoryEntry(taskId: remote.id, at: .now, reason: "Concurrent edit", snapshot: desired, losses: merged.losses), db) }
                mutation.base = visible; mutation.desired = merged.task
                if mutation.kind == .delete || mutation.kind == .restore { mutation.desired?.deletedAt = desired.deletedAt }
                visible = mutation.desired!
                try enqueue(mutation, db)
            } else { visible = desired; visible.serverID = remote.serverID }
        }
        try save(visible, db)
    }
}
