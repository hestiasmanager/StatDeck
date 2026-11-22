"use client";

import React, { useState } from "react";
import type { ChartBlock } from "@/lib/schemas/deck-schema";
import { formatChartValue } from "./chart-format";
import { SvgHorizontalBar } from "./svg-horizontal-bar";

interface SvgBarChartProps {
  chart: ChartBlock;
  accentColor?: string;
  inkColor?: string;
}

export function SvgBarChart({
  chart,
  accentColor = "#2563EB",
  inkColor = "#0F172A",
}: SvgBarChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const data = chart.data || [];
  if (data.length === 0) return null;

  const hasNegative = data.some((d) => d.value < 0);
  const hasLongLabels = data.some((d) => (d.label || "").trim().length > 10);

  // Auto-switch to Horizontal Bar Chart only when labels are long AND there are no negative values
  if (hasLongLabels && !hasNegative) {
    return <SvgHorizontalBar chart={chart} accentColor={accentColor} inkColor={inkColor} />;
  }

  const minValue = Math.min(...data.map((d) => d.value), 0);
  const maxValue = Math.max(...data.map((d) => d.value), 0);

  const barWidth = Math.max(22, Math.min(48, Math.floor(400 / (data.length * 1.5))));
  const gap = Math.floor(barWidth * 0.45);
  const totalWidth = data.length * (barWidth + gap);
  const viewBoxWidth = Math.max(totalWidth + 60, 480);

  const isLightInk =
    inkColor === "#F9FAFB" ||
    inkColor === "#FFFFFF" ||
    inkColor.toLowerCase().startsWith("#f") ||
    inkColor.toLowerCase().startsWith("#e");

  if (hasNegative) {
    // True zero baseline layout for datasets with negative values
    const topPadding = 30;
    const plotHeight = 200;
    const valueRange = (maxValue > 0 ? maxValue : 0) - minValue || 1;
    const zeroY = topPadding + (Math.max(0, maxValue) / valueRange) * plotHeight;
    const categoryY = topPadding + plotHeight + 36;
    const totalSvgHeight = categoryY + 24;

    const yMax = topPadding;
    const yMin = topPadding + plotHeight;

    return (
      <div className="w-full h-full flex flex-col items-center justify-center select-none flex-1 min-h-0">
        <svg
          viewBox={`0 -${topPadding} ${viewBoxWidth} ${totalSvgHeight + topPadding}`}
          className="w-full h-full max-h-full overflow-visible"
          aria-label={chart.title}
        >
          {/* Top positive max gridline */}
          {maxValue > 0 && (
            <g>
              <line
                x1="24"
                y1={yMax}
                x2={viewBoxWidth - 24}
                y2={yMax}
                stroke={inkColor}
                strokeOpacity={isLightInk ? "0.18" : "0.08"}
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x="20"
                y={yMax + 3}
                textAnchor="end"
                fontSize="9"
                fontFamily="var(--font-jetbrains-mono), monospace"
                className="tabular-nums font-medium"
                fill={isLightInk ? "#E2E8F0" : inkColor}
                opacity={isLightInk ? "0.9" : "0.6"}
              >
                {formatChartValue(maxValue, chart.unit)}
              </text>
            </g>
          )}

          {/* Intermediate positive gridline if space permits */}
          {maxValue > 0 && zeroY - yMax > 60 && (
            <g>
              <line
                x1="24"
                y1={(yMax + zeroY) / 2}
                x2={viewBoxWidth - 24}
                y2={(yMax + zeroY) / 2}
                stroke={inkColor}
                strokeOpacity={isLightInk ? "0.14" : "0.06"}
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x="20"
                y={(yMax + zeroY) / 2 + 3}
                textAnchor="end"
                fontSize="9"
                fontFamily="var(--font-jetbrains-mono), monospace"
                className="tabular-nums font-medium"
                fill={isLightInk ? "#E2E8F0" : inkColor}
                opacity={isLightInk ? "0.8" : "0.5"}
              >
                {formatChartValue(Math.round(maxValue / 2), chart.unit)}
              </text>
            </g>
          )}

          {/* Zero baseline (Solid line with 0 marker) */}
          <g>
            <line
              x1="20"
              y1={zeroY}
              x2={viewBoxWidth - 20}
              y2={zeroY}
              stroke={inkColor}
              strokeOpacity={isLightInk ? "0.45" : "0.35"}
              strokeWidth="1.5"
            />
            <text
              x="20"
              y={zeroY + 3}
              textAnchor="end"
              fontSize="9"
              fontFamily="var(--font-jetbrains-mono), monospace"
              className="tabular-nums font-bold"
              fill={isLightInk ? "#FFFFFF" : inkColor}
              opacity={isLightInk ? "1" : "0.8"}
            >
              {formatChartValue(0, chart.unit)}
            </text>
          </g>

          {/* Intermediate negative gridline if space permits */}
          {yMin - zeroY > 60 && (
            <g>
              <line
                x1="24"
                y1={(zeroY + yMin) / 2}
                x2={viewBoxWidth - 24}
                y2={(zeroY + yMin) / 2}
                stroke={inkColor}
                strokeOpacity={isLightInk ? "0.14" : "0.06"}
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x="20"
                y={(zeroY + yMin) / 2 + 3}
                textAnchor="end"
                fontSize="9"
                fontFamily="var(--font-jetbrains-mono), monospace"
                className="tabular-nums font-medium"
                fill={isLightInk ? "#E2E8F0" : inkColor}
                opacity={isLightInk ? "0.8" : "0.5"}
              >
                {formatChartValue(Math.round(minValue / 2), chart.unit)}
              </text>
            </g>
          )}

          {/* Bottom negative min gridline */}
          <g>
            <line
              x1="24"
              y1={yMin}
              x2={viewBoxWidth - 24}
              y2={yMin}
              stroke={inkColor}
              strokeOpacity={isLightInk ? "0.18" : "0.08"}
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <text
              x="20"
              y={yMin + 3}
              textAnchor="end"
              fontSize="9"
              fontFamily="var(--font-jetbrains-mono), monospace"
              className="tabular-nums font-medium"
              fill={isLightInk ? "#E2E8F0" : inkColor}
              opacity={isLightInk ? "0.9" : "0.6"}
            >
              {formatChartValue(minValue, chart.unit)}
            </text>
          </g>

          {/* Bars & Labels */}
          {data.map((d, i) => {
            const isNeg = d.value < 0;
            let barHeight: number;
            let barY: number;
            let valueY: number;

            if (isNeg) {
              barHeight = Math.max(6, (Math.abs(d.value) / valueRange) * plotHeight);
              barY = zeroY;
              valueY = zeroY + barHeight + 14;
            } else {
              barHeight = d.value === 0 ? 2 : Math.max(6, (d.value / valueRange) * plotHeight);
              barY = zeroY - barHeight;
              valueY = barY - 8;
            }

            const x = 36 + i * (barWidth + gap);
            const negativeColor = "#EF4444"; // Distinct red accent tone for negative values
            const barFill = d.color || (isNeg ? negativeColor : accentColor);
            const isHovered = hoveredIdx === i;

            return (
              <g
                key={i}
                className="cursor-pointer transition-all duration-200"
                onMouseEnter={() => setHoveredIdx(i)}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {/* Direct Value Label */}
                <text
                  x={x + barWidth / 2}
                  y={valueY}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fontFamily="var(--font-jetbrains-mono), monospace"
                  className="tabular-nums"
                  fill={isHovered ? (isNeg ? "#DC2626" : accentColor) : isNeg ? "#EF4444" : inkColor}
                  opacity={isHovered ? 1 : 0.85}
                >
                  {formatChartValue(d.value, chart.unit)}
                </text>

                {/* Bar rectangle with clean rounded caps */}
                <rect
                  x={x}
                  y={barY}
                  width={barWidth}
                  height={barHeight}
                  rx="5"
                  ry="5"
                  fill={barFill}
                  fillOpacity={isHovered ? 1 : 0.88}
                  filter={isHovered ? "drop-shadow(0px 4px 8px rgba(0,0,0,0.15))" : undefined}
                  className="transition-all duration-200"
                />

                {/* Category label safely aligned below plot area */}
                <text
                  x={x + barWidth / 2}
                  y={categoryY}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight={isHovered ? "600" : "500"}
                  fill={inkColor}
                  opacity={isHovered ? 1 : 0.75}
                >
                  {d.label}
                </text>

                {/* Interactive Tooltip Callout on Hover */}
                {isHovered && (
                  <g className="pointer-events-none transition-all duration-200">
                    <rect
                      x={x + barWidth / 2 - Math.max(45, (formatChartValue(d.value, chart.unit).length * 8 + 24) / 2)}
                      y={isNeg ? Math.min(categoryY - 14, valueY + 6) : Math.max(10, barY - 38)}
                      width={Math.max(90, formatChartValue(d.value, chart.unit).length * 8 + 24)}
                      height="24"
                      rx="6"
                      fill={inkColor}
                      filter="drop-shadow(0 2px 6px rgba(0,0,0,0.25))"
                    />
                    <text
                      x={x + barWidth / 2}
                      y={(isNeg ? Math.min(categoryY - 14, valueY + 6) : Math.max(10, barY - 38)) + 16}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fontFamily="var(--font-jetbrains-mono), monospace"
                      className="tabular-nums"
                      fill="#FFFFFF"
                    >
                      {formatChartValue(d.value, chart.unit)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  // Standard all-positive chart layout
  const chartHeight = 220;
  const gridLevels = [0.25, 0.5, 0.75, 1.0];
  const topPadding = 25;
  const standardMax = Math.max(maxValue, 1);

  return (
    <div className="w-full h-full flex flex-col items-center justify-center select-none flex-1 min-h-0">
      <svg
        viewBox={`0 -${topPadding} ${viewBoxWidth} ${chartHeight + 65 + topPadding}`}
        className="w-full h-full max-h-full overflow-visible"
        aria-label={chart.title}
      >
        {/* Subtle Horizontal Dashed Gridlines */}
        {gridLevels.map((lvl) => {
          const y = chartHeight - lvl * (chartHeight - 40);
          const gridVal = Math.round(standardMax * lvl);
          return (
            <g key={lvl}>
              <line
                x1="24"
                y1={y}
                x2={viewBoxWidth - 24}
                y2={y}
                stroke={inkColor}
                strokeOpacity={isLightInk ? "0.18" : "0.08"}
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x="20"
                y={y + 3}
                textAnchor="end"
                fontSize="9"
                fontFamily="var(--font-jetbrains-mono), monospace"
                className="tabular-nums font-medium"
                fill={isLightInk ? "#E2E8F0" : inkColor}
                opacity={isLightInk ? "0.9" : "0.6"}
              >
                {formatChartValue(gridVal, chart.unit)}
              </text>
            </g>
          );
        })}

        {/* Baseline */}
        <line
          x1="20"
          y1={chartHeight}
          x2={viewBoxWidth - 20}
          y2={chartHeight}
          stroke={inkColor}
          strokeOpacity="0.15"
          strokeWidth="1.5"
        />

        {/* Bars & Labels */}
        {data.map((d, i) => {
          const barHeight = Math.max(8, (d.value / standardMax) * (chartHeight - 40));
          const x = 36 + i * (barWidth + gap);
          const y = chartHeight - barHeight;
          const barFill = d.color || accentColor;
          const isHovered = hoveredIdx === i;

          return (
            <g
              key={i}
              className="cursor-pointer transition-all duration-200"
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              {/* Direct Value Label above Bar */}
              <text
                x={x + barWidth / 2}
                y={y - 8}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fontFamily="var(--font-jetbrains-mono), monospace"
                className="tabular-nums"
                fill={isHovered ? accentColor : inkColor}
                opacity={isHovered ? 1 : 0.85}
              >
                {formatChartValue(d.value, chart.unit)}
              </text>

              {/* Bar rectangle with clean rounded caps */}
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                rx="6"
                ry="6"
                fill={barFill}
                fillOpacity={isHovered ? 1 : 0.88}
                filter={isHovered ? "drop-shadow(0px 4px 8px rgba(0,0,0,0.15))" : undefined}
                className="transition-all duration-200"
              />

              {/* Category label below baseline */}
              <text
                x={x + barWidth / 2}
                y={chartHeight + 22}
                textAnchor="middle"
                fontSize="11"
                fontWeight={isHovered ? "600" : "500"}
                fill={inkColor}
                opacity={isHovered ? 1 : 0.75}
              >
                {d.label}
              </text>

              {/* Interactive Tooltip Callout on Hover */}
              {isHovered && (
                <g className="pointer-events-none transition-all duration-200">
                  <rect
                    x={x + barWidth / 2 - Math.max(45, (formatChartValue(d.value, chart.unit).length * 8 + 24) / 2)}
                    y={Math.max(10, y - 38)}
                    width={Math.max(90, formatChartValue(d.value, chart.unit).length * 8 + 24)}
                    height="24"
                    rx="6"
                    fill={inkColor}
                    filter="drop-shadow(0 2px 6px rgba(0,0,0,0.25))"
                  />
                  <text
                    x={x + barWidth / 2}
                    y={Math.max(10, y - 38) + 16}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="var(--font-jetbrains-mono), monospace"
                    className="tabular-nums"
                    fill="#FFFFFF"
                  >
                    {formatChartValue(d.value, chart.unit)}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
