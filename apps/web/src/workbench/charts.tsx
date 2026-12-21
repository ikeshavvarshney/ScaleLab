import { useEffect, useRef } from 'react'
import { init, use } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { measuredMetric, type Metrics } from '@scalelab/engine'
import { useReducedMotion } from '../use-reduced-motion'

use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

export interface Sample {
  time: number
  metrics: Metrics
}

export default function Charts({ samples, light }: { samples: Sample[]; light: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<ReturnType<typeof init> | undefined>(undefined)
  const reducedMotion = useReducedMotion()
  useEffect(() => {
    if (!host.current) return
    const instance = init(host.current, undefined, { renderer: 'canvas' })
    chart.current = instance
    let frame: number | undefined
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        instance.resize()
      })
    })
    observer.observe(host.current)
    return () => {
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      instance.dispose()
      chart.current = undefined
    }
  }, [])
  useEffect(() => {
    const label = light ? '#56617a' : '#a1adc1'
    const grid = light ? '#dce2ed' : '#2a3444'
    chart.current?.setOption({
      animation: !reducedMotion,
      animationDuration: 0,
      animationDurationUpdate: 180,
      animationEasingUpdate: 'cubicOut',
      color: ['#36d7c0', '#78a4ff', '#e9ae73'],
      tooltip: { trigger: 'axis', confine: true },
      legend: { top: 4, textStyle: { color: label, fontSize: 11 } },
      grid: { top: 39, left: 47, right: 47, bottom: 27 },
      xAxis: { type: 'value', name: 's', splitNumber: 5, axisLabel: { color: label, fontSize: 10 } },
      yAxis: [
        {
          type: 'value',
          name: 'req/s',
          splitNumber: 3,
          axisLabel: { color: label, fontSize: 10 },
          splitLine: { lineStyle: { color: grid } },
        },
        {
          type: 'value',
          name: 'ms',
          splitNumber: 3,
          axisLabel: { color: label, fontSize: 10 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Ingress',
          type: 'line',
          showSymbol: false,
          data: samples.map((sample) => [sample.time / 1000, sample.metrics.incomingRps]),
        },
        {
          name: 'Goodput',
          type: 'line',
          showSymbol: false,
          data: samples.map((sample) => [sample.time / 1000, sample.metrics.throughput]),
        },
        {
          name: 'P95 latency',
          type: 'line',
          yAxisIndex: 1,
          showSymbol: false,
          data: samples.map(({ time, metrics }) => [time / 1000, measuredMetric(metrics, 'p95Ms')]),
        },
      ],
    })
  }, [samples, light, reducedMotion])
  return (
    <div
      ref={host}
      className="chart"
      role="img"
      aria-label="Cumulative incoming rate, successful throughput, and P95 latency over virtual time"
    />
  )
}
