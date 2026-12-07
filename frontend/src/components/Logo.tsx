export default function Logo({ size = 26 }: { size?: number }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex items-center justify-center rounded-lg bg-primary" style={{ width: size, height: size }}>
        <svg width={size * 0.65} height={size * 0.65} viewBox="0 0 20 20" fill="none">
          <path d="M3 15 L8 7 L12 12 L17 4" stroke="#17210F" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <span className="text-lg font-bold tracking-wide">mylovart</span>
    </div>
  )
}
