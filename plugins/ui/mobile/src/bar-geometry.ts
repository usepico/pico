// Where the bar floats, which ios/App/App/HostScreen.swift (barRect) uses for the touches it takes, the page of the bar draws,
// and a host's page keeps clear.
export const BAR_HEIGHT = 60;
export const barBottom = "max(calc(env(safe-area-inset-bottom) - 7px), 12px)";
// From the bottom edge of the screen to the top of the bar, and a gap of 8px above it.
export const barRoom = `calc(${BAR_HEIGHT + 8}px + ${barBottom})`;
