import type { Lane } from '@/lib/stats/activity.mjs';

function lane(label: string, hint: string, color: string, wait = false) {
  return {label, hint, color, wait};
}

export const laneInfo: Record<Lane, ReturnType<typeof lane>> = {
  turns: lane('Turns', 'A turn can contain several actions. Its duration is excluded from action totals.', '#64748b'),
  messages: lane('Messages', 'A recorded message timestamp does not establish a duration.', '#6482ae'),
  turn_ttft: lane('Time to first token', 'From turn start to the first model token. This may include preparation before the request.', '#437adc', true),
  model_wait: lane('Model wait', 'From the recorded request start to the first token. This measures the initial wait for a response.', '#2563eb', true),
  tool_to_response: lane('After tool result', 'From a returned result to the next response signal in this turn. This can include scheduling and network time. The cause of the delay is unknown.', '#6877be'),
  response_elapsed: lane('Response time', 'Elapsed time between recorded response boundaries. It can include tools or streaming. Only an explicit first-token interval establishes model wait.', '#0e7490'),
  streaming: lane('Streaming', 'Time receiving a response after the first token.', '#0284c7'),
  model: lane('Model reports', 'Usage belongs to the reported response. A timestamp alone cannot measure wait time.', '#3981cf'),
  queue: lane('Queued', 'Time recorded in a queue before work began.', '#af6099', true),
  api_retry: lane('API retry', 'A recorded delay before another request attempt.', '#d97706', true),
  read: lane('Reading files', 'Explicit file reads and directory listings. Commands are grouped separately.', '#0d9488'),
  edit: lane('Editing files', 'Recorded file writes, edits and patches.', '#319356'),
  search: lane('Searching', 'Recorded search operations.', '#13819b'),
  command: lane('Commands', 'Time spent in the command invocation. The process can continue after the tool returns.', '#5674a4'),
  command_io: lane('Command I/O', 'This call can send input or check for output. Its purpose was not recorded separately.', '#6173aa'),
  command_poll: lane('Command wait', 'An explicit wait for output from a command or code runner.', '#675cc1', true),
  web: lane('Web search', 'Lookups, page opens and searches within a page. Only public URLs recorded by the tool are shown.', '#0891b2'),
  browser: lane('Browser', 'Recorded browser interactions.', '#148ca8'),
  mcp: lane('External tools', 'Calls to connected tools. Raw arguments and results stay private.', '#4d789f'),
  agent: lane('Agent actions', 'Starting or messaging an agent. Older recordings can also include undifferentiated waits.', '#a65a92'),
  agent_wait: lane('Subagent wait', 'The parent explicitly waited. Concurrent children count once on the parent clock.', '#b25188', true),
  user_wait: lane('User input', 'Time in a blocking request for user input.', '#8651bd', true),
  decision: lane('PCP decision', 'Owner-only interval from opening a question or revision until the response or closure. No message link is inferred.', '#8744b6', true),
  approval: lane('Approval tools', 'An approval-related operation without separate wait timing.', '#8666b3'),
  planning: lane('Planning', 'Recorded planning operations.', '#598553'),
  image: lane('Images', 'Recorded image operations.', '#298578'),
  compaction: lane('Compaction', 'A context compaction was recorded. A single timestamp marks its completion.', '#937542'),
  runner: lane('Code runners', 'JavaScript wrappers may launch commands, file edits and other tools. Each native operation is listed separately when available.', '#60798c'),
  other: lane('Other tools', 'This group includes tools without a dedicated row. Recognized names and commands appear when available.', '#687b94'),
  sleep: lane('Timer wait', 'Elapsed time for an explicit timer. The requested delay may differ.', '#987346', true),
  idle: lane('Idle', 'Only intervals explicitly identified as idle count here.', '#64748b'),
  unmeasured: lane('Unmeasured', 'No timed action covers this interval. It can include work recorded only by a timestamp or time between turns.', '#8795a6'),
};

export const waiting = (id: Lane) => laneInfo[id].wait;
