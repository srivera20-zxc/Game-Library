/** Lines as PresentMon writes them, for the tests. */
export const HEAD = 'Application,ProcessID,SwapChainAddress,FrameType,TimeInMs,MsBetweenSimulationStart,MsBetweenDisplayChange,MsUntilDisplayed,MsPCLatency,CPUStartTimeInMs,MsCPUBusy,MsGPUBusy,MsInstrumentedLatency'

export const row = (at: number, between: number, { pid = 7, name = 'Game.exe', chain = '0x1', latency = 'NA', type = 'Application', until = 10, simulation = 'NA', instrumented = 'NA' } = {}): string =>
  `${name},${pid},${chain},${type},${at},${simulation},${between},${until},${latency},${at - 9},4,6,${instrumented}`
