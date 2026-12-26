import { commandScreens, commandsFor, matchCommands, readCommand } from '../slash-commands'

const context = {
  canResearch: true, researching: false, canChooseAgent: true,
  canRetry: true, memoryOff: false, voice: false,
}

describe('slash commands', () => {
  it('opens immediately, handles case and preserves the original draft verbatim', () => {
    expect(readCommand('/')).toEqual({ query: '', draft: '' })
    expect(readCommand(' /AgEnt')).toEqual({ query: 'agent', draft: '' })
    expect(readCommand('  text with spaces  \n\n/briefing')).toEqual({ query: 'briefing', draft: '  text with spaces  \n' })
    expect(readCommand('question\n  /tasks')).toEqual({ query: 'tasks', draft: 'question' })
    expect(readCommand('/research Find sources\nfor my project')).toEqual({ query: 'research', draft: 'Find sources\nfor my project' })
  })

  it.each(['https://example.com/', '/tmp/my-file', 'a / b', '// comment', 'Read about /tasks here', 'C:/Users/name'])('leaves %s as ordinary text', (value) => {
    expect(readCommand(value)).toBeUndefined()
  })

  it('filters on command first, falls back to natural language and never duplicates a route', () => {
    const commands = commandsFor(context)
    expect(matchCommands(commands, 'app').map((c) => c.name)).toEqual(['approvals'])
    expect(matchCommands(commands, 'spending').map((c) => c.name)).toEqual(['usage'])
    expect(matchCommands(commands, 'nonesuch')).toEqual([])
    const names = commands.map((item) => item.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toEqual(expect.arrayContaining(Object.keys(commandScreens)))
  })

  it('omits unavailable actions and reflects the next voice and research actions', () => {
    const unavailable = commandsFor({ ...context, memoryOff: true, canResearch: false, canRetry: false, canChooseAgent: false })
    expect(unavailable.filter((c) => ['agent', 'retry', 'research', 'voice'].includes(c.name))).toEqual([])
    const active = commandsFor({ ...context, researching: true, voice: true })
    expect(active.find((c) => c.name === 'research')?.title).toBe('Return to chat')
    expect(active.find((c) => c.name === 'voice')?.title).toBe('Stop spoken replies')
  })
})
