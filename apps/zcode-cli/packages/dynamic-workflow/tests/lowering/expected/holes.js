const survey = await __host.ask("ask#1", __host.createActor("actor#1", "scout"), "list the slowest test files");
const plan = await __host.hole("hole#90e1c517", "plan grouping", `Slowest: ${survey.slowest}`, __src => eval(__src), async () => {
    __host.enterPhase("grouping");
    const draft = await __host.ask("hole#90e1c517/ask#1", __host.createActor("hole#90e1c517/actor#1", "grouper"), `Group by module: ${survey.slowest}`);
    __host.report("hole#90e1c517/report#1", { groups: draft.groups.length });
    return draft;
});
const order = await __host.hole("hole#90a034e1", "ordering", void 0, __src => eval(__src));
const done = await __host.ask("ask#2", __host.createActor("actor#2", "runner"), `Run ${plan.groups.length} groups, ${order} first`);
return await __host.hole("hole#d5805e56", "verdict", `Run result: ${done}`, __src => eval(__src));
