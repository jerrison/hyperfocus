import SwiftUI
import WidgetKit

@main
struct SuperfocusWidgetsBundle: WidgetBundle {
    var body: some Widget {
        ScheduleWidget()
        ProgressWidget()
        HabitWidget()
        HabitGridWidget()
        QuickActionsWidget()
        FocusLiveActivity()
    }
}
