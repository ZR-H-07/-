// DSH session format v4 requires every durable message to carry a
// producer-owned source kind. The guard's steer message uses this entry.
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'long-session-guard': { kind: 'long-session-guard' }
  }
}

export {}
