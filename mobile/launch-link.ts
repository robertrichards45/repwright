// Keep widget navigation separate from an intentional Coach microphone request.
export type LaunchLink = 'today' | 'workout' | 'check-in';

export function classifyLaunchLink(url: string | null | undefined): LaunchLink | null {
  switch (url) {
    case 'repwright://today': case 'repwright://today/': return 'today';
    case 'repwright://workout': case 'repwright://workout/': return 'workout';
    case 'repwright://coach/check-in': case 'repwright://coach/check-in/': return 'check-in';
    default: return null;
  }
}
