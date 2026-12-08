import type { AgentEvent, AgentEventStatus } from '../types/agent';
import { StatusBadge, type BadgeTone } from './StatusBadge';

interface AgentTimelineProps {
  events: AgentEvent[];
}

function eventTone(status: AgentEventStatus): BadgeTone {
  if (status === 'completed') return 'normal';
  if (status === 'warning') return 'warning';
  if (status === 'failed') return 'critical';
  return 'neutral';
}

export function AgentTimeline({ events }: AgentTimelineProps) {
  return (
    <section
      aria-labelledby="timeline-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <h2 id="timeline-heading" className="text-base font-bold text-slate-900">
          Agent Activity Timeline
        </h2>
        <span className="text-xs font-medium text-slate-600">{events.length} events</span>
      </div>

      {events.length === 0 ? (
        <p className="py-6 text-sm text-slate-600">
          No coordination runs yet. Click &ldquo;Run Emergency Coordination&rdquo; to start the
          multi-agent workflow.
        </p>
      ) : (
        <ol className="mt-4 space-y-3" aria-label="Agent execution timeline">
          {events.map((evt) => (
            <li
              key={evt.id}
              className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{evt.agentName}</span>
                  <span className="font-mono text-slate-500">{evt.eventType}</span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge label={evt.status} tone={eventTone(evt.status)} />
                  <time
                    dateTime={evt.timestamp}
                    className="text-slate-500"
                    title={evt.timestamp}
                  >
                    {new Date(evt.timestamp).toLocaleTimeString()}
                  </time>
                </div>
              </div>
              <p className="mt-1.5 text-slate-700">{evt.explanation}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
