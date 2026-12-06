const SWITCHABLE_COMMAND_CENTER_MODES = [
    "plan",
    "build",
    "edit",
    "guarded",
    "yolo",
];
export function formatAvailableCommandCenterModes() {
    // The menu no longer recommends Edit; explicit legacy commands still pass full-domain validation and trigger no mode migration.
    return SWITCHABLE_COMMAND_CENTER_MODES.filter((mode) => mode !== "edit").join(", ");
}
export function isSwitchableCommandCenterMode(value) {
    return SWITCHABLE_COMMAND_CENTER_MODES.includes(value);
}
