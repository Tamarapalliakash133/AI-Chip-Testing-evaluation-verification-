import {
  ResponsiveContainer,
  AreaChart,
  Area,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
export default function MetricPlot({
  data,
  field,
  fmt,
}: {
  data: Record<string, any>[];
  field: string;
  fmt: (value: any) => string;
}) {
  return (
    <ResponsiveContainer width="100%" height={192}>
      <AreaChart data={data}>
        <CartesianGrid stroke="#263343" vertical={false} />
        <XAxis dataKey="x" tick={{ fontSize: 11 }} />
        <YAxis width={58} tickFormatter={fmt} tick={{ fontSize: 10 }} />
        <Tooltip
          contentStyle={{
            background: "#121d2c",
            border: "1px solid #364960",
          }}
        />
        <Area
          type="linear"
          isAnimationActive={false}
          dataKey={field}
          stroke="#52dfc2"
          fill="#236a69"
          fillOpacity={0.28}
          dot={{ r: 2 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
