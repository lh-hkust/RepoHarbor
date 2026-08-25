# sse-progress Specification

## Purpose
TBD - created by archiving change async-task-manager. Update Purpose after archive.
## Requirements
### Requirement: SSE progress endpoint
The system SHALL provide a Server-Sent Events endpoint for real-time task progress updates.

#### Scenario: Subscribe to task progress
- **WHEN** client connects to `GET /api/tasks/:id/events` for a running task
- **THEN** system sends SSE events with `phase_change` type containing `{ phase, current, total }`
- **AND** system sends a final `task_completed` event with `{ status, duration_secs, ... }`

#### Scenario: Task not found
- **WHEN** client connects to `GET /api/tasks/:id/events` for a task not in the running map
- **THEN** system returns `404 Not Found`

#### Scenario: Heartbeat keep-alive
- **WHEN** a SSE connection is open but no progress events for 30 seconds
- **THEN** system sends a heartbeat comment to keep the connection alive

#### Scenario: Stream closes on completion
- **WHEN** a task completes and the `task_completed` event has been sent
- **THEN** system closes the SSE stream

### Requirement: Progress event types
The system SHALL emit two types of SSE events: `phase_change` and `task_completed`.

#### Scenario: Phase change event
- **WHEN** a worker transitions from clone → compare → download → apply phases
- **THEN** system sends `{ "type": "phase_change", "task_id": "...", "phase": "compare", "current": 45, "total": 120 }`

#### Scenario: Task completed event on success
- **WHEN** a task completes successfully
- **THEN** system sends `{ "type": "task_completed", "task_id": "...", "status": "success", "duration_secs": 42, "files_added": 5 }`

#### Scenario: Task completed event on failure
- **WHEN** a task fails
- **THEN** system sends `{ "type": "task_completed", "task_id": "...", "status": "failed", "error": "...", "category": "network" }`

