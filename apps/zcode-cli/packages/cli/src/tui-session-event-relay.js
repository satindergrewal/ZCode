export function createTuiSessionEventRelay(input) {
    const sinks = new Set();
    let detachCurrent;
    const detach = () => {
        detachCurrent?.();
        detachCurrent = undefined;
    };
    const reattach = () => {
        detach();
        if (sinks.size === 0)
            return;
        const subscribe = input.readSubscriber(input.currentRuntime());
        detachCurrent = subscribe?.({
            onSessionEvent: (event) => {
                // Iterate the Set directly: JS Set iteration is safe against removal-during-iteration (removed-unvisited entries are skipped),
                // so a sink unsubscribing inside the callback neither breaks this fan-out nor receives this event again.
                for (const sink of sinks)
                    sink(event);
            },
        });
    };
    return {
        addSink: (sink) => {
            sinks.add(sink);
            if (sinks.size === 1)
                reattach();
            return () => {
                sinks.delete(sink);
                if (sinks.size === 0)
                    detach();
            };
        },
        reattach,
        detach,
        isAttached: () => detachCurrent !== undefined,
    };
}
