class AIClient {
  constructor(supabaseClient) { this.sb = supabaseClient; }

  async sendTurn(chatId, turnId, scope) {
    const {data,error} = await this.sb.functions.invoke('chat-whiteboard', {
      body:{chatId,turnId,scope}
    });
    if (error) {
      const result = await error.context?.json?.().catch(() => null);
      throw new Error(result?.error || 'Could not connect to Socra. Try again.');
    }
    if (typeof data?.content !== 'string') throw new Error('Socra returned an empty reply.');
    return data;
  }
}
