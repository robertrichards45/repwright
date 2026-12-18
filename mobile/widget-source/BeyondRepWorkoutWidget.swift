import SwiftUI
import WidgetKit

// The initial widget is always a shortcut. The app, not the widget, resolves
// the current workout after loading its own storage. No shared workout data.
private struct WorkoutShortcutEntry: TimelineEntry {
    let date: Date
}

private struct WorkoutShortcutProvider: TimelineProvider {
    func placeholder(in context: Context) -> WorkoutShortcutEntry {
        WorkoutShortcutEntry(date: .now)
    }

    func getSnapshot(in context: Context, completion: @escaping (WorkoutShortcutEntry) -> Void) {
        completion(placeholder(in: context))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<WorkoutShortcutEntry>) -> Void) {
        completion(Timeline(entries: [placeholder(in: context)], policy: .never))
    }
}

private struct WorkoutShortcutView: View {
    private let black = Color(red: 0.043, green: 0.051, blue: 0.067)
    private let crimson = Color(red: 0.91, green: 0.25, blue: 0.21)

    private var label: some View {
        VStack(alignment: .leading, spacing: 7) {
            Image(systemName: "dumbbell.fill")
                .font(.system(size: 23, weight: .semibold))
                .foregroundStyle(crimson)
                .accessibilityHidden(true)
            Spacer(minLength: 4)
            Text("BeyondRep")
                .font(.headline)
                .foregroundStyle(.white)
            Text("Open workout")
                .font(.caption)
                .foregroundStyle(.white.opacity(0.78))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .widgetURL(URL(string: "repwright://workout"))
    }

    var body: some View {
        if #available(iOSApplicationExtension 17.0, *) {
            label.containerBackground(for: .widget) { black }
        } else {
            label.padding(13).background(black)
        }
    }
}

@main
struct BeyondRepWorkoutWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "BeyondRepWorkoutShortcut", provider: WorkoutShortcutProvider()) { _ in
            WorkoutShortcutView()
        }
        .configurationDisplayName("BeyondRep Workout")
        .description("Open your workout or see today’s plan.")
        .supportedFamilies([.systemSmall])
    }
}
