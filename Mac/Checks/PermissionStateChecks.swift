import Foundation
import Observation
import Synchronization

@main struct PermissionStateChecks {
    @MainActor static func main() throws {
        func check(_ condition: Bool, _ message: String) throws {
            if !condition { throw NSError(domain: "btd.permissionChecks", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
        }
        var grantedByOS = false
        let state = RecorderPermissions(checkAccessibility: { grantedByOS })
        try check(!state.accessibilityGranted, "Initial denial was not reflected")
        let invalidated = Mutex(false)
        withObservationTracking {
            _ = state.accessibilityGranted
        } onChange: {
            invalidated.withLock { $0 = true }
        }
        grantedByOS = true
        try check(!state.accessibilityGranted, "The fixture changed without a refresh")
        state.refresh(deniedBrowsers: [])
        try check(state.accessibilityGranted, "Refresh did not see the new grant")
        try check(invalidated.withLock { $0 }, "The permission UI was not invalidated")
        grantedByOS = false
        state.refresh(deniedBrowsers: ["Synthetic Browser"])
        try check(!state.accessibilityGranted, "Refresh did not see revocation")
        try check(state.deniedBrowsers == ["Synthetic Browser"], "Browser denial was not visible")
        grantedByOS = true
        state.refresh(deniedBrowsers: [])
        try check(state.accessibilityGranted && state.deniedBrowsers.isEmpty, "Stale permission state survived refresh")
        print("Permission state checks passed: grant, revocation, UI invalidation and cleared denial state. No macOS permissions were changed.")
    }
}
