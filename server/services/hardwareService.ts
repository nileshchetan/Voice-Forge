import os from 'node:os';
import type { HardwareTelemetry } from '../../src/shared/types';
import { fetchPythonHardware } from '../adapters/voiceEngineAdapter';

let prevCpuTimes = sampleCpuTotals();

function sampleCpuTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

function computeHostCpuPercent(): number {
  const current = sampleCpuTotals();
  const idleDelta = current.idle - prevCpuTimes.idle;
  const totalDelta = current.total - prevCpuTimes.total;
  prevCpuTimes = current;

  if (totalDelta <= 0) {
    const load1 = os.loadavg()[0] || 0;
    const cores = Math.max(1, os.cpus().length);
    return Math.min(100, Math.max(0, Math.round((load1 / cores) * 100)));
  }

  const busy = Math.max(0, totalDelta - idleDelta);
  return Math.min(100, Math.max(0, Math.round((busy / totalDelta) * 100)));
}

export async function getHardwareTelemetry(): Promise<HardwareTelemetry> {
  const cpus = os.cpus();
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);

  const hostRamTotalGb = Math.round((totalBytes / 1024 ** 3) * 10) / 10;
  const hostRamUsedGb = Math.round((usedBytes / 1024 ** 3) * 10) / 10;
  const hostCpuPercent = computeHostCpuPercent();

  const pyHw = await fetchPythonHardware();

  const rawCpuModel = cpus[0]?.model?.trim() || '';
  const safeCpuModel =
    rawCpuModel && rawCpuModel.toLowerCase() !== 'unknown'
      ? rawCpuModel
      : `${os.arch().toUpperCase()} · ${cpus.length}-Core Host CPU`;

  if (pyHw.connected) {
    const ramTotalGb = pyHw.ramTotalGb ?? hostRamTotalGb;
    const ramUsedGb = pyHw.ramUsedGb ?? hostRamUsedGb;
    return {
      hostSource: 'python_gpu_server',
      cpuUsagePercent: pyHw.cpuUsagePercent ?? hostCpuPercent,
      cpuCores: cpus.length,
      cpuModel: safeCpuModel,
      ramUsedGb,
      ramTotalGb,
      ramUsagePercent: ramTotalGb > 0 ? Math.round((ramUsedGb / ramTotalGb) * 100) : 0,
      gpuAvailable: pyHw.gpuAvailable,
      gpuName: pyHw.gpuName,
      gpuUsagePercent: pyHw.gpuUsagePercent,
      vramUsedGb: pyHw.vramUsedGb,
      vramTotalGb: pyHw.vramTotalGb,
      pythonEngineConnected: true,
      timestamp: new Date().toISOString(),
    };
  }

  return {
    hostSource: 'node_host',
    cpuUsagePercent: hostCpuPercent,
    cpuCores: cpus.length,
    cpuModel: safeCpuModel,
    ramUsedGb: hostRamUsedGb,
    ramTotalGb: hostRamTotalGb,
    ramUsagePercent: hostRamTotalGb > 0 ? Math.round((hostRamUsedGb / hostRamTotalGb) * 100) : 0,
    gpuAvailable: false,
    gpuName: null,
    gpuUsagePercent: null,
    vramUsedGb: null,
    vramTotalGb: null,
    pythonEngineConnected: false,
    timestamp: new Date().toISOString(),
  };
}
