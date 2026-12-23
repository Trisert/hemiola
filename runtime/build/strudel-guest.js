(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, {
        get: all[name],
        enumerable: true,
        configurable: true
      });
  };

  // vendor/strudel/pattern/index.mjs
  var exports_pattern = {};
  __export(exports_pattern, {
    ClockCollator: () => ClockCollator,
    Fraction: () => fraction_default,
    Hap: () => Hap,
    Pattern: () => Pattern,
    State: () => State,
    TimeSpan: () => TimeSpan,
    __chooseWith: () => __chooseWith,
    _brandBy: () => _brandBy,
    _fitslice: () => _fitslice,
    _irand: () => _irand,
    _keyDown: () => _keyDown,
    _match: () => _match,
    _mod: () => _mod,
    _morph: () => _morph,
    _polymeterListSteps: () => _polymeterListSteps,
    _retime: () => _retime,
    _slices: () => _slices,
    add: () => add,
    almostAlways: () => almostAlways,
    almostNever: () => almostNever,
    always: () => always,
    and: () => and,
    apply: () => apply,
    applyN: () => applyN,
    arp: () => arp,
    arpWith: () => arpWith,
    arrange: () => arrange,
    averageArray: () => averageArray,
    band: () => band,
    base: () => base,
    beat: () => beat,
    berlin: () => berlin,
    binary: () => binary,
    binaryL: () => binaryL,
    binaryN: () => binaryN,
    binaryNL: () => binaryNL,
    bind: () => bind,
    bite: () => bite,
    bjork: () => bjork,
    bjorklund: () => bjorklund,
    blshift: () => blshift,
    bor: () => bor,
    brak: () => brak,
    brand: () => brand,
    brandBy: () => brandBy,
    brshift: () => brshift,
    bxor: () => bxor,
    bypass: () => bypass,
    cat: () => cat,
    ceil: () => ceil,
    choose: () => choose,
    chooseCycles: () => chooseCycles,
    chooseIn: () => chooseIn,
    chooseInWith: () => chooseInWith,
    chooseWith: () => chooseWith,
    chunk: () => chunk,
    chunkBack: () => chunkBack,
    chunkBackInto: () => chunkBackInto,
    chunkInto: () => chunkInto,
    chunkback: () => chunkback,
    chunkbackinto: () => chunkbackinto,
    chunkinto: () => chunkinto,
    clamp: () => clamp,
    close: () => close,
    compress: () => compress,
    compressSpan: () => compressSpan,
    compressspan: () => compressspan,
    constant: () => constant,
    contract: () => contract,
    cosine: () => cosine,
    cosine2: () => cosine2,
    curry: () => curry,
    cycleStruct: () => cycleStruct,
    cycleToSeconds: () => cycleToSeconds,
    cyclesPer: () => cyclesPer,
    cyclestruct: () => cyclestruct,
    degrade: () => degrade,
    degradeBy: () => degradeBy,
    degradeByWith: () => degradeByWith,
    div: () => div,
    drawLine: () => drawLine_default,
    drop: () => drop,
    early: () => early,
    echoWith: () => echoWith,
    echowith: () => echowith,
    eish: () => eish,
    eq: () => eq,
    eqt: () => eqt,
    errorLogger: () => errorLogger,
    euclid: () => euclid,
    euclidLegato: () => euclidLegato,
    euclidLegatoRot: () => euclidLegatoRot,
    euclidRot: () => euclidRot,
    euclidish: () => euclidish,
    euclidrot: () => euclidrot,
    every: () => every,
    expand: () => expand,
    extend: () => extend,
    fairShare: () => fairShare,
    fast: () => fast,
    fastChunk: () => fastChunk,
    fastGap: () => fastGap,
    fastcat: () => fastcat,
    fastchunk: () => fastchunk,
    fastgap: () => fastgap,
    filter: () => filter,
    filterWhen: () => filterWhen,
    firstOf: () => firstOf,
    floor: () => floor,
    focus: () => focus,
    focusSpan: () => focusSpan,
    focusspan: () => focusspan,
    freqToMidi: () => freqToMidi,
    fromBipolar: () => fromBipolar,
    func: () => func,
    gap: () => gap,
    getAccidentalsOffset: () => getAccidentalsOffset,
    getCurrentKeyboardState: () => getCurrentKeyboardState,
    getEventOffsetMs: () => getEventOffsetMs,
    getFreq: () => getFreq,
    getFrequency: () => getFrequency,
    getPerformanceTimeSeconds: () => getPerformanceTimeSeconds,
    getPlayableNoteValue: () => getPlayableNoteValue,
    getRandsAtTime: () => getRandsAtTime,
    getSoundIndex: () => getSoundIndex,
    grow: () => grow,
    growlist: () => growlist,
    gt: () => gt,
    gte: () => gte,
    id: () => id,
    inhabit: () => inhabit,
    inhabitmod: () => inhabitmod,
    innerBind: () => innerBind,
    inside: () => inside,
    inv: () => inv,
    invert: () => invert,
    irand: () => irand,
    isNote: () => isNote,
    isNoteWithOctave: () => isNoteWithOctave,
    isPattern: () => isPattern,
    isaw: () => isaw,
    isaw2: () => isaw2,
    isobite: () => isobite,
    isquare: () => isquare,
    isquare2: () => isquare2,
    iter: () => iter,
    iterBack: () => iterBack,
    iterback: () => iterback,
    itri: () => itri,
    itri2: () => itri2,
    keep: () => keep,
    keepif: () => keepif,
    keyAlias: () => keyAlias,
    keyDown: () => keyDown,
    lastOf: () => lastOf,
    late: () => late,
    lcm: () => lcm,
    linger: () => linger,
    listRange: () => listRange,
    log2: () => log2,
    logKey: () => logKey,
    logger: () => logger,
    lt: () => lt,
    lte: () => lte,
    makeJoinedPatternFunction: () => makeJoinedPatternFunction,
    mapArgs: () => mapArgs,
    mask: () => mask,
    midi2note: () => midi2note,
    midiToFreq: () => midiToFreq,
    mod: () => mod,
    morph: () => morph,
    mouseX: () => mouseX,
    mouseY: () => mouseY,
    mousex: () => mousex,
    mousey: () => mousey,
    mul: () => mul2,
    nanFallback: () => nanFallback,
    ne: () => ne,
    net: () => net,
    never: () => never,
    noteToMidi: () => noteToMidi,
    nothing: () => nothing,
    numeralArgs: () => numeralArgs,
    objectMap: () => objectMap,
    off: () => off,
    often: () => often,
    open: () => open,
    or: () => or,
    outerBind: () => outerBind,
    outside: () => outside,
    pace: () => pace,
    pairs: () => pairs,
    palindrome: () => palindrome,
    parray: () => parray,
    parseNumeral: () => parseNumeral,
    partials: () => partials,
    per: () => per,
    perCycle: () => perCycle,
    perlin: () => perlin,
    perx: () => perx,
    phases: () => phases,
    pick: () => pick,
    pickF: () => pickF,
    pickOut: () => pickOut,
    pickReset: () => pickReset,
    pickRestart: () => pickRestart,
    pickSqueeze: () => pickSqueeze,
    pickmod: () => pickmod,
    pickmodF: () => pickmodF,
    pickmodOut: () => pickmodOut,
    pickmodReset: () => pickmodReset,
    pickmodRestart: () => pickmodRestart,
    pickmodSqueeze: () => pickmodSqueeze,
    ply: () => ply,
    plyForEach: () => plyForEach,
    plyWith: () => plyWith,
    pm: () => pm,
    polyBind: () => polyBind,
    polymeter: () => polymeter,
    polyrhythm: () => polyrhythm,
    pow: () => pow,
    pr: () => pr,
    press: () => press,
    pressBy: () => pressBy,
    pure: () => pure,
    rand: () => rand,
    rand2: () => rand2,
    randL: () => randL,
    randcat: () => randcat,
    randrun: () => randrun,
    range: () => range,
    range2: () => range2,
    rangex: () => rangex,
    rarely: () => rarely,
    ratio: () => ratio,
    ref: () => ref,
    register: () => register,
    reify: () => reify,
    removeUndefineds: () => removeUndefineds,
    repeatCycles: () => repeatCycles,
    replicate: () => replicate,
    reset_state: () => reset_state,
    reset_timelines: () => reset_timelines,
    rev: () => rev,
    revv: () => revv,
    rib: () => rib,
    ribbon: () => ribbon,
    rotate: () => rotate,
    round: () => round,
    run: () => run,
    saw: () => saw,
    saw2: () => saw2,
    scramble: () => scramble,
    secondsPer: () => secondsPer,
    seed: () => seed,
    seg: () => seg,
    segment: () => segment,
    seq: () => seq,
    seqPLoop: () => seqPLoop,
    sequence: () => sequence,
    sequenceP: () => sequenceP,
    set: () => set,
    setDefaultJoin: () => setDefaultJoin,
    setStringParser: () => setStringParser,
    shrink: () => shrink,
    shrinklist: () => shrinklist,
    shuffle: () => shuffle,
    signal: () => signal,
    silence: () => silence,
    sine: () => sine,
    sine2: () => sine2,
    slow: () => slow,
    slowChunk: () => slowChunk,
    slowcat: () => slowcat,
    slowcatPrime: () => slowcatPrime,
    slowchunk: () => slowchunk,
    smooth: () => smooth,
    sol2note: () => sol2note,
    someCycles: () => someCycles,
    someCyclesBy: () => someCyclesBy,
    sometimes: () => sometimes,
    sometimesBy: () => sometimesBy,
    sparsity: () => sparsity,
    sper: () => sper,
    splitAt: () => splitAt,
    square: () => square,
    square2: () => square2,
    squeeze: () => squeeze,
    squeezeBind: () => squeezeBind,
    stack: () => stack,
    stackBy: () => stackBy,
    stackCenter: () => stackCenter,
    stackCentre: () => stackCentre,
    stackLeft: () => stackLeft,
    stackRepeat: () => stackRepeat,
    stackRight: () => stackRight,
    steady: () => steady,
    stepBind: () => stepBind,
    stepRegister: () => stepRegister,
    stepalt: () => stepalt,
    stepcat: () => stepcat,
    stepearly: () => stepearly,
    steplate: () => steplate,
    stringifyValues: () => stringifyValues,
    struct: () => struct,
    strudelScope: () => strudelScope,
    stutWith: () => stutWith,
    stutwith: () => stutwith,
    sub: () => sub,
    superimpose: () => superimpose,
    swing: () => swing,
    swingBy: () => swingBy,
    take: () => take,
    throwUnknownArgs: () => throwUnknownArgs,
    time: () => time,
    timeCat: () => timeCat,
    timecat: () => timecat,
    timeline: () => timeline,
    toBipolar: () => toBipolar,
    tokenizeNote: () => tokenizeNote,
    tour: () => tour,
    tri: () => tri,
    tri2: () => tri2,
    undegrade: () => undegrade,
    undegradeBy: () => undegradeBy,
    uniq: () => uniq,
    uniqsort: () => uniqsort,
    uniqsortr: () => uniqsortr,
    useRNG: () => useRNG,
    valueToMidi: () => valueToMidi,
    wchoose: () => wchoose,
    wchooseCycles: () => wchooseCycles,
    when: () => when,
    whenKey: () => whenKey,
    withSeed: () => withSeed,
    withStep: () => withStep,
    withValue: () => withValue,
    within: () => within,
    worklet: () => worklet,
    wrandcat: () => wrandcat,
    zip: () => zip,
    zipWith: () => zipWith,
    zoom: () => zoom,
    zoomArc: () => zoomArc,
    zoomarc: () => zoomarc
  });

  // vendor/strudel/mini/index.mjs
  var exports_mini = {};
  __export(exports_mini, {
    StartRules: () => peg$allowedStartRules,
    SyntaxError: () => peg$SyntaxError,
    getLeafLocation: () => getLeafLocation,
    getLeafLocations: () => getLeafLocations,
    getLeaves: () => getLeaves,
    h: () => h,
    m: () => m,
    mini: () => mini,
    mini2ast: () => mini2ast,
    miniAllStrings: () => miniAllStrings,
    minify: () => minify,
    parse: () => peg$parse,
    patternifyAST: () => patternifyAST
  });

  // vendor/strudel/controls.mjs
  var exports_controls = {};
  __export(exports_controls, {
    FXr: () => FXr,
    FXrel: () => FXrel,
    FXrelease: () => FXrelease,
    accelerate: () => accelerate,
    activeLabel: () => activeLabel,
    ad: () => ad,
    adsr: () => adsr,
    amp: () => amp,
    analyze: () => analyze,
    anchor: () => anchor,
    ar: () => ar,
    as: () => as,
    asym: () => asym,
    att: () => att,
    attack: () => attack,
    bandf: () => bandf,
    bandq: () => bandq,
    bank: () => bank,
    bbexpr: () => bbexpr,
    bbst: () => bbst,
    begin: () => begin,
    bgain: () => bgain,
    binshift: () => binshift,
    bmod: () => bmod,
    bp: () => bp,
    bpa: () => bpa,
    bpattack: () => bpattack,
    bpd: () => bpd,
    bpdc: () => bpdc,
    bpdecay: () => bpdecay,
    bpdepth: () => bpdepth,
    bpdepthfreq: () => bpdepthfreq,
    bpdepthfrequency: () => bpdepthfrequency,
    bpe: () => bpe,
    bpenv: () => bpenv,
    bpf: () => bpf,
    bpq: () => bpq,
    bpr: () => bpr,
    bprate: () => bprate,
    bprelease: () => bprelease,
    bps: () => bps,
    bpshape: () => bpshape,
    bpskew: () => bpskew,
    bpsustain: () => bpsustain,
    bpsync: () => bpsync,
    bus: () => bus,
    busgain: () => busgain,
    byteBeatExpression: () => byteBeatExpression,
    byteBeatStartTime: () => byteBeatStartTime,
    ccn: () => ccn,
    ccv: () => ccv,
    ch: () => ch,
    channel: () => channel,
    channels: () => channels,
    chebyshev: () => chebyshev,
    chop: () => chop,
    chord: () => chord,
    chorus: () => chorus,
    clip: () => clip,
    coarse: () => coarse,
    color: () => color,
    colour: () => colour,
    comb: () => comb,
    compressor: () => compressor,
    compressorAttack: () => compressorAttack,
    compressorKnee: () => compressorKnee,
    compressorRatio: () => compressorRatio,
    compressorRelease: () => compressorRelease,
    control: () => control,
    cps: () => cps,
    createParam: () => createParam,
    createParams: () => createParams,
    crush: () => crush,
    ctf: () => ctf,
    ctlNum: () => ctlNum,
    ctranspose: () => ctranspose,
    cubic: () => cubic,
    curve: () => curve,
    cut: () => cut,
    cutoff: () => cutoff,
    dec: () => dec,
    decay: () => decay,
    degree: () => degree,
    delay: () => delay,
    delayfb: () => delayfb,
    delayfeedback: () => delayfeedback,
    delaysync: () => delaysync,
    delayt: () => delayt,
    delaytime: () => delaytime,
    deltaSlide: () => deltaSlide,
    density: () => density,
    det: () => det,
    detune: () => detune,
    dfb: () => dfb,
    dict: () => dict,
    dictionary: () => dictionary,
    diode: () => diode,
    dist: () => dist,
    distort: () => distort,
    distorttype: () => distorttype,
    distortvol: () => distortvol,
    djf: () => djf,
    drive: () => drive,
    dry: () => dry,
    ds: () => ds,
    dt: () => dt,
    duck: () => duck,
    duckattack: () => duckattack,
    duckdepth: () => duckdepth,
    duckonset: () => duckonset,
    dur: () => dur,
    duration: () => duration,
    echo: () => echo,
    end: () => end,
    enhance: () => enhance,
    env: () => env,
    expression: () => expression,
    fadeInTime: () => fadeInTime,
    fadeOutTime: () => fadeOutTime,
    fadeTime: () => fadeTime,
    fanchor: () => fanchor,
    fft: () => fft,
    fit: () => fit,
    flux: () => flux,
    fluxBy: () => fluxBy,
    fluxby: () => fluxby,
    fm: () => fm,
    fm1: () => fm1,
    fm2: () => fm2,
    fm3: () => fm3,
    fm4: () => fm4,
    fm5: () => fm5,
    fm6: () => fm6,
    fm7: () => fm7,
    fm8: () => fm8,
    fmatt: () => fmatt,
    fmatt1: () => fmatt1,
    fmatt2: () => fmatt2,
    fmatt3: () => fmatt3,
    fmatt4: () => fmatt4,
    fmatt5: () => fmatt5,
    fmatt6: () => fmatt6,
    fmatt7: () => fmatt7,
    fmatt8: () => fmatt8,
    fmattack: () => fmattack,
    fmattack1: () => fmattack1,
    fmattack2: () => fmattack2,
    fmattack3: () => fmattack3,
    fmattack4: () => fmattack4,
    fmattack5: () => fmattack5,
    fmattack6: () => fmattack6,
    fmattack7: () => fmattack7,
    fmattack8: () => fmattack8,
    fmdec: () => fmdec,
    fmdec1: () => fmdec1,
    fmdec2: () => fmdec2,
    fmdec3: () => fmdec3,
    fmdec4: () => fmdec4,
    fmdec5: () => fmdec5,
    fmdec6: () => fmdec6,
    fmdec7: () => fmdec7,
    fmdec8: () => fmdec8,
    fmdecay: () => fmdecay,
    fmdecay1: () => fmdecay1,
    fmdecay2: () => fmdecay2,
    fmdecay3: () => fmdecay3,
    fmdecay4: () => fmdecay4,
    fmdecay5: () => fmdecay5,
    fmdecay6: () => fmdecay6,
    fmdecay7: () => fmdecay7,
    fmdecay8: () => fmdecay8,
    fme: () => fme,
    fmenv: () => fmenv,
    fmenv1: () => fmenv1,
    fmenv2: () => fmenv2,
    fmenv3: () => fmenv3,
    fmenv4: () => fmenv4,
    fmenv5: () => fmenv5,
    fmenv6: () => fmenv6,
    fmenv7: () => fmenv7,
    fmenv8: () => fmenv8,
    fmh: () => fmh,
    fmh1: () => fmh1,
    fmh2: () => fmh2,
    fmh3: () => fmh3,
    fmh4: () => fmh4,
    fmh5: () => fmh5,
    fmh6: () => fmh6,
    fmh7: () => fmh7,
    fmh8: () => fmh8,
    fmi: () => fmi,
    fmi1: () => fmi1,
    fmi2: () => fmi2,
    fmi3: () => fmi3,
    fmi4: () => fmi4,
    fmi5: () => fmi5,
    fmi6: () => fmi6,
    fmi7: () => fmi7,
    fmi8: () => fmi8,
    fmrel: () => fmrel,
    fmrel1: () => fmrel1,
    fmrel2: () => fmrel2,
    fmrel3: () => fmrel3,
    fmrel4: () => fmrel4,
    fmrel5: () => fmrel5,
    fmrel6: () => fmrel6,
    fmrel7: () => fmrel7,
    fmrel8: () => fmrel8,
    fmrelease: () => fmrelease,
    fmrelease1: () => fmrelease1,
    fmrelease2: () => fmrelease2,
    fmrelease3: () => fmrelease3,
    fmrelease4: () => fmrelease4,
    fmrelease5: () => fmrelease5,
    fmrelease6: () => fmrelease6,
    fmrelease7: () => fmrelease7,
    fmrelease8: () => fmrelease8,
    fmsus: () => fmsus,
    fmsus1: () => fmsus1,
    fmsus2: () => fmsus2,
    fmsus3: () => fmsus3,
    fmsus4: () => fmsus4,
    fmsus5: () => fmsus5,
    fmsus6: () => fmsus6,
    fmsus7: () => fmsus7,
    fmsus8: () => fmsus8,
    fmsustain: () => fmsustain,
    fmsustain1: () => fmsustain1,
    fmsustain2: () => fmsustain2,
    fmsustain3: () => fmsustain3,
    fmsustain4: () => fmsustain4,
    fmsustain5: () => fmsustain5,
    fmsustain6: () => fmsustain6,
    fmsustain7: () => fmsustain7,
    fmsustain8: () => fmsustain8,
    fmwave: () => fmwave,
    fmwave1: () => fmwave1,
    fmwave2: () => fmwave2,
    fmwave3: () => fmwave3,
    fmwave4: () => fmwave4,
    fmwave5: () => fmwave5,
    fmwave6: () => fmwave6,
    fmwave7: () => fmwave7,
    fmwave8: () => fmwave8,
    fold: () => fold,
    frameRate: () => frameRate,
    frames: () => frames,
    freeze: () => freeze,
    freq: () => freq,
    fshift: () => fshift,
    fshiftnote: () => fshiftnote,
    fshiftphase: () => fshiftphase,
    ftype: () => ftype,
    fxr: () => fxr,
    gain: () => gain,
    gat: () => gat,
    gate: () => gate,
    getControlName: () => getControlName,
    hard: () => hard,
    harmonic: () => harmonic,
    hbrick: () => hbrick,
    hcutoff: () => hcutoff,
    hold: () => hold,
    hours: () => hours,
    hp: () => hp,
    hpa: () => hpa,
    hpattack: () => hpattack,
    hpd: () => hpd,
    hpdc: () => hpdc,
    hpdecay: () => hpdecay,
    hpdepth: () => hpdepth,
    hpdepthfreq: () => hpdepthfreq,
    hpdepthfrequency: () => hpdepthfrequency,
    hpe: () => hpe,
    hpenv: () => hpenv,
    hpf: () => hpf,
    hpq: () => hpq,
    hpr: () => hpr,
    hprate: () => hprate,
    hprelease: () => hprelease,
    hps: () => hps,
    hpshape: () => hpshape,
    hpskew: () => hpskew,
    hpsustain: () => hpsustain,
    hpsync: () => hpsync,
    hresonance: () => hresonance,
    hsl: () => hsl,
    hsla: () => hsla,
    hurry: () => hurry,
    i: () => i,
    imag: () => imag,
    ir: () => ir,
    irbegin: () => irbegin,
    iresponse: () => iresponse,
    irspeed: () => irspeed,
    isControlName: () => isControlName,
    jux: () => jux,
    juxBy: () => juxBy,
    juxFlip: () => juxFlip,
    juxFlipBy: () => juxFlipBy,
    juxby: () => juxby,
    juxflipby: () => juxflipby,
    kcutoff: () => kcutoff,
    krush: () => krush,
    label: () => label,
    lbrick: () => lbrick,
    legato: () => legato,
    leslie: () => leslie,
    lfo: () => lfo,
    lock: () => lock,
    loop: () => loop,
    loopAt: () => loopAt,
    loopAtCps: () => loopAtCps,
    loopBegin: () => loopBegin,
    loopEnd: () => loopEnd,
    loopat: () => loopat,
    loopatcps: () => loopatcps,
    loopb: () => loopb,
    loope: () => loope,
    lp: () => lp,
    lpa: () => lpa,
    lpattack: () => lpattack,
    lpd: () => lpd,
    lpdc: () => lpdc,
    lpdecay: () => lpdecay,
    lpdepth: () => lpdepth,
    lpdepthfreq: () => lpdepthfreq,
    lpdepthfrequency: () => lpdepthfrequency,
    lpe: () => lpe,
    lpenv: () => lpenv,
    lpf: () => lpf,
    lpq: () => lpq,
    lpr: () => lpr,
    lprate: () => lprate,
    lprelease: () => lprelease,
    lps: () => lps,
    lpshape: () => lpshape,
    lpskew: () => lpskew,
    lpsustain: () => lpsustain,
    lpsync: () => lpsync,
    lrate: () => lrate,
    lsize: () => lsize,
    midibend: () => midibend,
    midichan: () => midichan,
    midicmd: () => midicmd,
    midimap: () => midimap,
    midiport: () => midiport,
    miditouch: () => miditouch,
    minutes: () => minutes,
    mode: () => mode,
    mtranspose: () => mtranspose,
    n: () => n,
    noise: () => noise,
    note: () => note,
    nrpnn: () => nrpnn,
    nrpv: () => nrpv,
    nudge: () => nudge,
    oct: () => oct,
    octave: () => octave,
    octaveR: () => octaveR,
    octaves: () => octaves,
    octer: () => octer,
    octersub: () => octersub,
    octersubsub: () => octersubsub,
    offset: () => offset,
    orbit: () => orbit,
    oschost: () => oschost,
    oscport: () => oscport,
    overgain: () => overgain,
    overshape: () => overshape,
    pan: () => pan,
    panchor: () => panchor,
    panorient: () => panorient,
    panspan: () => panspan,
    pansplay: () => pansplay,
    panwidth: () => panwidth,
    patt: () => patt,
    pattack: () => pattack,
    pcurve: () => pcurve,
    pdec: () => pdec,
    pdecay: () => pdecay,
    penv: () => penv,
    ph: () => ph,
    phasdp: () => phasdp,
    phaser: () => phaser,
    phasercenter: () => phasercenter,
    phaserdepth: () => phaserdepth,
    phaserrate: () => phaserrate,
    phasersweep: () => phasersweep,
    phc: () => phc,
    phd: () => phd,
    phs: () => phs,
    pitchJump: () => pitchJump,
    pitchJumpTime: () => pitchJumpTime,
    polyTouch: () => polyTouch,
    postgain: () => postgain,
    prel: () => prel,
    prelease: () => prelease,
    progNum: () => progNum,
    psus: () => psus,
    psustain: () => psustain,
    pw: () => pw,
    pwrate: () => pwrate,
    pwsweep: () => pwsweep,
    rdim: () => rdim,
    real: () => real,
    registerControl: () => registerControl,
    registerMultiControl: () => registerMultiControl,
    rel: () => rel,
    release: () => release,
    resonance: () => resonance,
    rfade: () => rfade,
    ring: () => ring,
    ringdf: () => ringdf,
    ringf: () => ringf,
    rlp: () => rlp,
    room: () => room,
    roomdim: () => roomdim,
    roomfade: () => roomfade,
    roomlp: () => roomlp,
    roomsize: () => roomsize,
    rsize: () => rsize,
    s: () => s,
    scram: () => scram,
    scrub: () => scrub,
    scut: () => scut,
    seconds: () => seconds,
    semitone: () => semitone,
    shape: () => shape,
    sinefold: () => sinefold,
    size: () => size,
    slice: () => slice,
    slide: () => slide,
    smear: () => smear,
    soft: () => soft,
    songPtr: () => songPtr,
    sound: () => sound,
    source: () => source,
    speed: () => speed,
    splice: () => splice,
    spread: () => spread,
    squiz: () => squiz,
    src: () => src,
    stackcut: () => stackcut,
    stepsPerOctave: () => stepsPerOctave,
    stretch: () => stretch,
    striate: () => striate,
    stut: () => stut,
    sus: () => sus,
    sustain: () => sustain,
    sustainpedal: () => sustainpedal,
    sysex: () => sysex,
    sysexdata: () => sysexdata,
    sysexid: () => sysexid,
    sz: () => sz,
    transient: () => transient,
    trem: () => trem,
    tremolo: () => tremolo,
    tremolodepth: () => tremolodepth,
    tremolophase: () => tremolophase,
    tremoloshape: () => tremoloshape,
    tremoloskew: () => tremoloskew,
    tremolosync: () => tremolosync,
    triode: () => triode,
    tsdelay: () => tsdelay,
    uid: () => uid,
    unison: () => unison,
    unit: () => unit,
    v: () => v,
    val: () => val,
    vel: () => vel,
    velocity: () => velocity,
    vib: () => vib,
    vibmod: () => vibmod,
    vibrato: () => vibrato,
    vmod: () => vmod,
    voice: () => voice,
    vowel: () => vowel,
    warp: () => warp,
    warpatt: () => warpatt,
    warpattack: () => warpattack,
    warpdc: () => warpdc,
    warpdec: () => warpdec,
    warpdecay: () => warpdecay,
    warpdepth: () => warpdepth,
    warpenv: () => warpenv,
    warpmode: () => warpmode,
    warprate: () => warprate,
    warprel: () => warprel,
    warprelease: () => warprelease,
    warpshape: () => warpshape,
    warpskew: () => warpskew,
    warpsus: () => warpsus,
    warpsustain: () => warpsustain,
    warpsync: () => warpsync,
    waveloss: () => waveloss,
    wavetablePhaseRand: () => wavetablePhaseRand,
    wavetablePosition: () => wavetablePosition,
    wavetableWarp: () => wavetableWarp,
    wavetableWarpMode: () => wavetableWarpMode,
    wt: () => wt,
    wtatt: () => wtatt,
    wtattack: () => wtattack,
    wtdc: () => wtdc,
    wtdec: () => wtdec,
    wtdecay: () => wtdecay,
    wtdepth: () => wtdepth,
    wtenv: () => wtenv,
    wtphaserand: () => wtphaserand,
    wtrate: () => wtrate,
    wtrel: () => wtrel,
    wtrelease: () => wtrelease,
    wtshape: () => wtshape,
    wtskew: () => wtskew,
    wtsus: () => wtsus,
    wtsustain: () => wtsustain,
    wtsync: () => wtsync,
    xfade: () => xfade,
    xsdelay: () => xsdelay,
    zcrush: () => zcrush,
    zdelay: () => zdelay,
    zmod: () => zmod,
    znoise: () => znoise,
    zrand: () => zrand,
    zzfx: () => zzfx
  });

  // node_modules/fraction.js/dist/fraction.mjs
  if (typeof BigInt === "undefined")
    BigInt = function(n) {
      if (isNaN(n))
        throw new Error("");
      return n;
    };
  var C_ZERO = BigInt(0);
  var C_ONE = BigInt(1);
  var C_TWO = BigInt(2);
  var C_THREE = BigInt(3);
  var C_FIVE = BigInt(5);
  var C_TEN = BigInt(10);
  var MAX_INTEGER = BigInt(Number.MAX_SAFE_INTEGER);
  var MAX_CYCLE_LEN = 2000;
  var P = {
    "s": C_ONE,
    "n": C_ZERO,
    "d": C_ONE
  };
  function assign(n, s) {
    try {
      n = BigInt(n);
    } catch (e) {
      throw InvalidParameter();
    }
    return n * s;
  }
  function ifloor(x) {
    return typeof x === "bigint" ? x : Math.floor(x);
  }
  function newFraction(n, d) {
    if (d === C_ZERO) {
      throw DivisionByZero();
    }
    const f = Object.create(Fraction.prototype);
    f["s"] = n < C_ZERO ? -C_ONE : C_ONE;
    n = n < C_ZERO ? -n : n;
    const a = gcd(n, d);
    f["n"] = n / a;
    f["d"] = d / a;
    return f;
  }
  var FACTORSTEPS = [C_TWO * C_TWO, C_TWO, C_TWO * C_TWO, C_TWO, C_TWO * C_TWO, C_TWO * C_THREE, C_TWO, C_TWO * C_THREE];
  function factorize(n) {
    const factors = Object.create(null);
    if (n <= C_ONE) {
      factors[n] = C_ONE;
      return factors;
    }
    const add = (p) => {
      factors[p] = (factors[p] || C_ZERO) + C_ONE;
    };
    while (n % C_TWO === C_ZERO) {
      add(C_TWO);
      n /= C_TWO;
    }
    while (n % C_THREE === C_ZERO) {
      add(C_THREE);
      n /= C_THREE;
    }
    while (n % C_FIVE === C_ZERO) {
      add(C_FIVE);
      n /= C_FIVE;
    }
    for (let si = 0, p = C_TWO + C_FIVE;p * p <= n; ) {
      while (n % p === C_ZERO) {
        add(p);
        n /= p;
      }
      p += FACTORSTEPS[si];
      si = si + 1 & 7;
    }
    if (n > C_ONE)
      add(n);
    return factors;
  }
  var parse = function(p1, p2) {
    let n = C_ZERO, d = C_ONE, s = C_ONE;
    if (p1 === undefined || p1 === null) {} else if (p2 !== undefined) {
      if (typeof p1 === "bigint") {
        n = p1;
      } else if (isNaN(p1)) {
        throw InvalidParameter();
      } else if (p1 % 1 !== 0) {
        throw NonIntegerParameter();
      } else {
        n = BigInt(p1);
      }
      if (typeof p2 === "bigint") {
        d = p2;
      } else if (isNaN(p2)) {
        throw InvalidParameter();
      } else if (p2 % 1 !== 0) {
        throw NonIntegerParameter();
      } else {
        d = BigInt(p2);
      }
      s = n * d;
    } else if (typeof p1 === "object") {
      if ("d" in p1 && "n" in p1) {
        n = BigInt(p1["n"]);
        d = BigInt(p1["d"]);
        if ("s" in p1)
          n *= BigInt(p1["s"]);
      } else if (0 in p1) {
        n = BigInt(p1[0]);
        if (1 in p1)
          d = BigInt(p1[1]);
      } else if (typeof p1 === "bigint") {
        n = p1;
      } else {
        throw InvalidParameter();
      }
      s = n * d;
    } else if (typeof p1 === "number") {
      if (isNaN(p1)) {
        throw InvalidParameter();
      }
      if (p1 < 0) {
        s = -C_ONE;
        p1 = -p1;
      }
      if (p1 % 1 === 0) {
        n = BigInt(p1);
      } else {
        let z = 1;
        let A = 0, B = 1;
        let C = 1, D = 1;
        let N = 1e7;
        if (p1 >= 1) {
          z = 10 ** Math.floor(1 + Math.log10(p1));
          p1 /= z;
        }
        while (B <= N && D <= N) {
          let M = (A + C) / (B + D);
          if (p1 === M) {
            if (B + D <= N) {
              n = A + C;
              d = B + D;
            } else if (D > B) {
              n = C;
              d = D;
            } else {
              n = A;
              d = B;
            }
            break;
          } else {
            if (p1 > M) {
              A += C;
              B += D;
            } else {
              C += A;
              D += B;
            }
            if (B > N) {
              n = C;
              d = D;
            } else {
              n = A;
              d = B;
            }
          }
        }
        n = BigInt(n) * BigInt(z);
        d = BigInt(d);
      }
    } else if (typeof p1 === "string") {
      let ndx = 0;
      let v = C_ZERO, w = C_ZERO, x = C_ZERO, y = C_ONE, z = C_ONE;
      let match = p1.replace(/_/g, "").match(/\d+|./g);
      if (match === null)
        throw InvalidParameter();
      if (match[ndx] === "-") {
        s = -C_ONE;
        ndx++;
      } else if (match[ndx] === "+") {
        ndx++;
      }
      if (match.length === ndx + 1) {
        w = assign(match[ndx++], s);
      } else if (match[ndx + 1] === "." || match[ndx] === ".") {
        if (match[ndx] !== ".") {
          v = assign(match[ndx++], s);
        }
        ndx++;
        if (ndx + 1 === match.length || match[ndx + 1] === "(" && match[ndx + 3] === ")" || match[ndx + 1] === "'" && match[ndx + 3] === "'") {
          w = assign(match[ndx], s);
          y = C_TEN ** BigInt(match[ndx].length);
          ndx++;
        }
        if (match[ndx] === "(" && match[ndx + 2] === ")" || match[ndx] === "'" && match[ndx + 2] === "'") {
          x = assign(match[ndx + 1], s);
          z = C_TEN ** BigInt(match[ndx + 1].length) - C_ONE;
          ndx += 3;
        }
      } else if (match[ndx + 1] === "/" || match[ndx + 1] === ":") {
        w = assign(match[ndx], s);
        y = assign(match[ndx + 2], C_ONE);
        ndx += 3;
      } else if (match[ndx + 3] === "/" && match[ndx + 1] === " ") {
        v = assign(match[ndx], s);
        w = assign(match[ndx + 2], s);
        y = assign(match[ndx + 4], C_ONE);
        ndx += 5;
      }
      if (match.length <= ndx) {
        d = y * z;
        s = n = x + d * v + z * w;
      } else {
        throw InvalidParameter();
      }
    } else if (typeof p1 === "bigint") {
      n = p1;
      s = p1;
      d = C_ONE;
    } else {
      throw InvalidParameter();
    }
    if (d === C_ZERO) {
      throw DivisionByZero();
    }
    P["s"] = s < C_ZERO ? -C_ONE : C_ONE;
    P["n"] = n < C_ZERO ? -n : n;
    P["d"] = d < C_ZERO ? -d : d;
  };
  function modpow(b, e, m) {
    let r = C_ONE;
    for (;e > C_ZERO; b = b * b % m, e >>= C_ONE) {
      if (e & C_ONE) {
        r = r * b % m;
      }
    }
    return r;
  }
  function cycleLen(n, d) {
    for (;d % C_TWO === C_ZERO; d /= C_TWO) {}
    for (;d % C_FIVE === C_ZERO; d /= C_FIVE) {}
    if (d === C_ONE)
      return C_ZERO;
    let rem = C_TEN % d;
    let t = 1;
    for (;rem !== C_ONE; t++) {
      rem = rem * C_TEN % d;
      if (t > MAX_CYCLE_LEN)
        return C_ZERO;
    }
    return BigInt(t);
  }
  function cycleStart(n, d, len) {
    let rem1 = C_ONE;
    let rem2 = modpow(C_TEN, len, d);
    for (let t = 0;t < 300; t++) {
      if (rem1 === rem2)
        return BigInt(t);
      rem1 = rem1 * C_TEN % d;
      rem2 = rem2 * C_TEN % d;
    }
    return 0;
  }
  function gcd(a, b) {
    if (!a)
      return b;
    if (!b)
      return a;
    while (true) {
      a %= b;
      if (!a)
        return b;
      b %= a;
      if (!b)
        return a;
    }
  }
  function Fraction(a, b) {
    parse(a, b);
    if (this instanceof Fraction) {
      a = gcd(P["d"], P["n"]);
      this["s"] = P["s"];
      this["n"] = P["n"] / a;
      this["d"] = P["d"] / a;
    } else {
      return newFraction(P["s"] * P["n"], P["d"]);
    }
  }
  var DivisionByZero = function() {
    return new Error("Division by Zero");
  };
  var InvalidParameter = function() {
    return new Error("Invalid argument");
  };
  var NonIntegerParameter = function() {
    return new Error("Parameters must be integer");
  };
  Fraction.prototype = {
    "s": C_ONE,
    "n": C_ZERO,
    "d": C_ONE,
    "abs": function() {
      return newFraction(this["n"], this["d"]);
    },
    "neg": function() {
      return newFraction(-this["s"] * this["n"], this["d"]);
    },
    "add": function(a, b) {
      parse(a, b);
      return newFraction(this["s"] * this["n"] * P["d"] + P["s"] * this["d"] * P["n"], this["d"] * P["d"]);
    },
    "sub": function(a, b) {
      parse(a, b);
      return newFraction(this["s"] * this["n"] * P["d"] - P["s"] * this["d"] * P["n"], this["d"] * P["d"]);
    },
    "mul": function(a, b) {
      parse(a, b);
      return newFraction(this["s"] * P["s"] * this["n"] * P["n"], this["d"] * P["d"]);
    },
    "div": function(a, b) {
      parse(a, b);
      return newFraction(this["s"] * P["s"] * this["n"] * P["d"], this["d"] * P["n"]);
    },
    "clone": function() {
      return newFraction(this["s"] * this["n"], this["d"]);
    },
    "mod": function(a, b) {
      if (a === undefined) {
        return newFraction(this["s"] * this["n"] % this["d"], C_ONE);
      }
      parse(a, b);
      if (C_ZERO === P["n"] * this["d"]) {
        throw DivisionByZero();
      }
      return newFraction(this["s"] * (P["d"] * this["n"]) % (P["n"] * this["d"]), P["d"] * this["d"]);
    },
    "gcd": function(a, b) {
      parse(a, b);
      return newFraction(gcd(P["n"], this["n"]) * gcd(P["d"], this["d"]), P["d"] * this["d"]);
    },
    "lcm": function(a, b) {
      parse(a, b);
      if (P["n"] === C_ZERO && this["n"] === C_ZERO) {
        return newFraction(C_ZERO, C_ONE);
      }
      return newFraction(P["n"] * this["n"], gcd(P["n"], this["n"]) * gcd(P["d"], this["d"]));
    },
    "inverse": function() {
      return newFraction(this["s"] * this["d"], this["n"]);
    },
    "pow": function(a, b) {
      parse(a, b);
      if (P["d"] === C_ONE) {
        if (P["s"] < C_ZERO) {
          return newFraction((this["s"] * this["d"]) ** P["n"], this["n"] ** P["n"]);
        } else {
          return newFraction((this["s"] * this["n"]) ** P["n"], this["d"] ** P["n"]);
        }
      }
      if (this["s"] < C_ZERO)
        return null;
      let N = factorize(this["n"]);
      let D = factorize(this["d"]);
      let n = C_ONE;
      let d = C_ONE;
      for (let k in N) {
        if (k === "1")
          continue;
        if (k === "0") {
          n = C_ZERO;
          break;
        }
        N[k] *= P["n"];
        if (N[k] % P["d"] === C_ZERO) {
          N[k] /= P["d"];
        } else
          return null;
        n *= BigInt(k) ** N[k];
      }
      for (let k in D) {
        if (k === "1")
          continue;
        D[k] *= P["n"];
        if (D[k] % P["d"] === C_ZERO) {
          D[k] /= P["d"];
        } else
          return null;
        d *= BigInt(k) ** D[k];
      }
      if (P["s"] < C_ZERO) {
        return newFraction(d, n);
      }
      return newFraction(n, d);
    },
    "log": function(a, b) {
      parse(a, b);
      if (this["s"] <= C_ZERO || P["s"] <= C_ZERO)
        return null;
      const allPrimes = Object.create(null);
      const baseFactors = factorize(P["n"]);
      const T1 = factorize(P["d"]);
      const numberFactors = factorize(this["n"]);
      const T2 = factorize(this["d"]);
      for (const prime in T1) {
        baseFactors[prime] = (baseFactors[prime] || C_ZERO) - T1[prime];
      }
      for (const prime in T2) {
        numberFactors[prime] = (numberFactors[prime] || C_ZERO) - T2[prime];
      }
      for (const prime in baseFactors) {
        if (prime === "1")
          continue;
        allPrimes[prime] = true;
      }
      for (const prime in numberFactors) {
        if (prime === "1")
          continue;
        allPrimes[prime] = true;
      }
      let retN = null;
      let retD = null;
      for (const prime in allPrimes) {
        const baseExponent = baseFactors[prime] || C_ZERO;
        const numberExponent = numberFactors[prime] || C_ZERO;
        if (baseExponent === C_ZERO) {
          if (numberExponent !== C_ZERO) {
            return null;
          }
          continue;
        }
        let curN = numberExponent;
        let curD = baseExponent;
        const gcdValue = gcd(curN, curD);
        curN /= gcdValue;
        curD /= gcdValue;
        if (retN === null && retD === null) {
          retN = curN;
          retD = curD;
        } else if (curN * retD !== retN * curD) {
          return null;
        }
      }
      return retN !== null && retD !== null ? newFraction(retN, retD) : null;
    },
    "equals": function(a, b) {
      parse(a, b);
      return this["s"] * this["n"] * P["d"] === P["s"] * P["n"] * this["d"];
    },
    "lt": function(a, b) {
      parse(a, b);
      return this["s"] * this["n"] * P["d"] < P["s"] * P["n"] * this["d"];
    },
    "lte": function(a, b) {
      parse(a, b);
      return this["s"] * this["n"] * P["d"] <= P["s"] * P["n"] * this["d"];
    },
    "gt": function(a, b) {
      parse(a, b);
      return this["s"] * this["n"] * P["d"] > P["s"] * P["n"] * this["d"];
    },
    "gte": function(a, b) {
      parse(a, b);
      return this["s"] * this["n"] * P["d"] >= P["s"] * P["n"] * this["d"];
    },
    "compare": function(a, b) {
      parse(a, b);
      let t = this["s"] * this["n"] * P["d"] - P["s"] * P["n"] * this["d"];
      return (C_ZERO < t) - (t < C_ZERO);
    },
    "ceil": function(places) {
      places = C_TEN ** BigInt(places || 0);
      return newFraction(ifloor(this["s"] * places * this["n"] / this["d"]) + (places * this["n"] % this["d"] > C_ZERO && this["s"] >= C_ZERO ? C_ONE : C_ZERO), places);
    },
    "floor": function(places) {
      places = C_TEN ** BigInt(places || 0);
      return newFraction(ifloor(this["s"] * places * this["n"] / this["d"]) - (places * this["n"] % this["d"] > C_ZERO && this["s"] < C_ZERO ? C_ONE : C_ZERO), places);
    },
    "round": function(places) {
      places = C_TEN ** BigInt(places || 0);
      return newFraction(ifloor(this["s"] * places * this["n"] / this["d"]) + this["s"] * ((this["s"] >= C_ZERO ? C_ONE : C_ZERO) + C_TWO * (places * this["n"] % this["d"]) > this["d"] ? C_ONE : C_ZERO), places);
    },
    "roundTo": function(a, b) {
      parse(a, b);
      const n = this["n"] * P["d"];
      const d = this["d"] * P["n"];
      const r = n % d;
      let k = ifloor(n / d);
      if (r + r >= d) {
        k++;
      }
      return newFraction(this["s"] * k * P["n"], P["d"]);
    },
    "divisible": function(a, b) {
      parse(a, b);
      if (P["n"] === C_ZERO)
        return false;
      return this["n"] * P["d"] % (P["n"] * this["d"]) === C_ZERO;
    },
    "valueOf": function() {
      return Number(this["s"] * this["n"]) / Number(this["d"]);
    },
    "toString": function(dec = 15) {
      let N = this["n"];
      let D = this["d"];
      let cycLen = cycleLen(N, D);
      let cycOff = cycleStart(N, D, cycLen);
      let str = this["s"] < C_ZERO ? "-" : "";
      str += ifloor(N / D);
      N %= D;
      N *= C_TEN;
      if (N)
        str += ".";
      if (cycLen) {
        for (let i = cycOff;i--; ) {
          str += ifloor(N / D);
          N %= D;
          N *= C_TEN;
        }
        str += "(";
        for (let i = cycLen;i--; ) {
          str += ifloor(N / D);
          N %= D;
          N *= C_TEN;
        }
        str += ")";
      } else {
        for (let i = dec;N && i--; ) {
          str += ifloor(N / D);
          N %= D;
          N *= C_TEN;
        }
      }
      return str;
    },
    "toFraction": function(showMixed = false) {
      let n = this["n"];
      let d = this["d"];
      let str = this["s"] < C_ZERO ? "-" : "";
      if (d === C_ONE) {
        str += n;
      } else {
        const whole = ifloor(n / d);
        if (showMixed && whole > C_ZERO) {
          str += whole;
          str += " ";
          n %= d;
        }
        str += n;
        str += "/";
        str += d;
      }
      return str;
    },
    "toLatex": function(showMixed = false) {
      let n = this["n"];
      let d = this["d"];
      let str = this["s"] < C_ZERO ? "-" : "";
      if (d === C_ONE) {
        str += n;
      } else {
        const whole = ifloor(n / d);
        if (showMixed && whole > C_ZERO) {
          str += whole;
          n %= d;
        }
        str += "\\frac{";
        str += n;
        str += "}{";
        str += d;
        str += "}";
      }
      return str;
    },
    "toContinued": function() {
      let a = this["n"];
      let b = this["d"];
      const res = [];
      while (b) {
        res.push(ifloor(a / b));
        const t = a % b;
        a = b;
        b = t;
      }
      return res;
    },
    "simplify": function(eps = 0.001) {
      const ieps = BigInt(Math.ceil(1 / eps));
      const thisABS = this["abs"]();
      const cont = thisABS["toContinued"]();
      for (let i = 1;i < cont.length; i++) {
        let s = newFraction(cont[i - 1], C_ONE);
        for (let k = i - 2;k >= 0; k--) {
          s = s["inverse"]()["add"](cont[k]);
        }
        let t = s["sub"](thisABS);
        if (t["n"] * ieps < t["d"]) {
          return s["mul"](this["s"]);
        }
      }
      return this;
    }
  };

  // vendor/strudel/pattern/timespan.mjs
  class TimeSpan {
    constructor(begin, end) {
      this.begin = fraction_default(begin);
      this.end = fraction_default(end);
    }
    get spanCycles() {
      const spans = [];
      let begin = this.begin;
      const end = this.end;
      const end_sam = end.sam();
      if (begin.equals(end)) {
        return [new TimeSpan(begin, end)];
      }
      while (end.gt(begin)) {
        if (begin.sam().equals(end_sam)) {
          spans.push(new TimeSpan(begin, this.end));
          break;
        }
        const next_begin = begin.nextSam();
        spans.push(new TimeSpan(begin, next_begin));
        begin = next_begin;
      }
      return spans;
    }
    get duration() {
      return this.end.sub(this.begin);
    }
    cycleArc() {
      const b = this.begin.cyclePos();
      const e = b.add(this.duration);
      return new TimeSpan(b, e);
    }
    withTime(func_time) {
      return new TimeSpan(func_time(this.begin), func_time(this.end));
    }
    withEnd(func_time) {
      return new TimeSpan(this.begin, func_time(this.end));
    }
    withCycle(func_time) {
      const sam = this.begin.sam();
      const b = sam.add(func_time(this.begin.sub(sam)));
      const e = sam.add(func_time(this.end.sub(sam)));
      return new TimeSpan(b, e);
    }
    intersection(other) {
      const intersect_begin = this.begin.max(other.begin);
      const intersect_end = this.end.min(other.end);
      if (intersect_begin.gt(intersect_end)) {
        return;
      }
      if (intersect_begin.equals(intersect_end)) {
        if (intersect_begin.equals(this.end) && this.begin.lt(this.end)) {
          return;
        }
        if (intersect_begin.equals(other.end) && other.begin.lt(other.end)) {
          return;
        }
      }
      return new TimeSpan(intersect_begin, intersect_end);
    }
    intersection_e(other) {
      const result = this.intersection(other);
      if (result == undefined) {
        throw Error("TimeSpans do not intersect");
      }
      return result;
    }
    midpoint() {
      return this.begin.add(this.duration.div(fraction_default(2)));
    }
    equals(other) {
      return this.begin.equals(other.begin) && this.end.equals(other.end);
    }
    show() {
      return this.begin.show() + " → " + this.end.show();
    }
  }
  var timespan_default = TimeSpan;

  // vendor/strudel/pattern/logger.mjs
  var logKey = "strudel.log";
  var debounce = 1000;
  var lastMessage;
  var lastTime;
  function errorLogger(e, origin = "cyclist") {
    if (typeof process !== "undefined" && false) {}
    logger(`[${origin}] error: ${e.message}`);
  }
  function logger(message, type, data = {}) {
    let t = performance.now();
    if (lastMessage === message && t - lastTime < debounce) {
      return;
    }
    lastMessage = message;
    lastTime = t;
    console.log(`%c${message}`, "background-color: black;color:white;border-radius:15px");
    if (typeof document !== "undefined" && typeof CustomEvent !== "undefined") {
      document.dispatchEvent(new CustomEvent(logKey, {
        detail: {
          message,
          type,
          data
        }
      }));
    }
  }
  logger.key = logKey;

  // vendor/strudel/pattern/util.mjs
  var isNoteWithOctave = (name) => /^[a-gA-G][#bsf]*[0-9]*$/.test(name);
  var isNote = (name) => /^[a-gA-G][#bsf]*-?[0-9]*$/.test(name);
  var tokenizeNote = (note) => {
    if (typeof note !== "string") {
      return [];
    }
    const [pc, acc = "", oct] = note.match(/^([a-gA-G])([#bsf]*)(-?[0-9]*)$/)?.slice(1) || [];
    if (!pc) {
      return [];
    }
    return [pc, acc, oct ? Number(oct) : undefined];
  };
  var chromas = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  var accs = { "#": 1, b: -1, s: 1, f: -1 };
  var getAccidentalsOffset = (accidentals) => {
    return accidentals?.split("").reduce((o, char) => o + accs[char], 0) || 0;
  };
  var noteToMidi = (note, defaultOctave = 3) => {
    const [pc, acc, oct = defaultOctave] = tokenizeNote(note);
    if (!pc) {
      throw new Error('not a note: "' + note + '"');
    }
    const chroma = chromas[pc.toLowerCase()];
    const offset = getAccidentalsOffset(acc);
    return (Number(oct) + 1) * 12 + chroma + offset;
  };
  var midiToFreq = (n) => {
    return Math.pow(2, (n - 69) / 12) * 440;
  };
  var freqToMidi = (freq) => {
    return 12 * Math.log(freq / 440) / Math.LN2 + 69;
  };
  var valueToMidi = (value, fallbackValue) => {
    if (typeof value !== "object") {
      throw new Error("valueToMidi: expected object value");
    }
    let { freq, note } = value;
    if (typeof freq === "number") {
      return freqToMidi(freq);
    }
    if (typeof note === "string") {
      return noteToMidi(note);
    }
    if (typeof note === "number") {
      return note;
    }
    if (!fallbackValue) {
      throw new Error("valueToMidi: expected freq or note to be set");
    }
    return fallbackValue;
  };
  var getEventOffsetMs = (targetTimeSeconds, currentTimeSeconds) => {
    return (targetTimeSeconds - currentTimeSeconds) * 1000;
  };
  var pcs = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  var midi2note = (n) => {
    const oct = Math.floor(n / 12) - 1;
    const pc = pcs[n % 12];
    return pc + oct;
  };
  var _mod = (n, m) => (n % m + m) % m;
  var averageArray = (arr) => arr.reduce((a, b) => a + b) / arr.length;
  function nanFallback(value, fallback = 0) {
    if (isNaN(Number(value))) {
      logger(`"${value}" is not a number, falling back to ${fallback}`, "warning");
      return fallback;
    }
    return value;
  }
  var getSoundIndex = (n, numSounds) => {
    return _mod(Math.round(nanFallback(n ?? 0, 0)), numSounds);
  };
  var getPlayableNoteValue = (hap) => {
    let { value, context } = hap;
    let note = value;
    if (typeof note === "object" && !Array.isArray(note)) {
      note = note.note || note.n || note.value;
      if (note === undefined) {
        throw new Error(`cannot find a playable note for ${JSON.stringify(value)}`);
      }
    }
    if (typeof note === "number" && context.type !== "frequency") {
      note = midiToFreq(hap.value);
    } else if (typeof note === "number" && context.type === "frequency") {
      note = hap.value;
    } else if (typeof note !== "string" || !isNote(note)) {
      throw new Error("not a note: " + JSON.stringify(note));
    }
    return note;
  };
  var getFrequency = (hap) => {
    let { value, context } = typeof hap == "object" ? hap : { value: hap, context: { type: "note" } };
    if (typeof value === "object") {
      if (value.freq) {
        return value.freq;
      }
      return getFreq(value.note ?? value.n ?? value.value);
    }
    if (typeof value === "number" && context.type !== "frequency") {
      value = midiToFreq(value);
    } else if (typeof value === "string" && isNote(value)) {
      value = midiToFreq(noteToMidi(value));
    } else if (typeof value !== "number") {
      throw new Error("not a note or frequency: " + value);
    }
    return value;
  };
  var getFreq = (hap) => getFrequency(hap);
  var rotate = (arr, n) => arr.slice(n).concat(arr.slice(0, n));
  var removeUndefineds = (xs) => xs.filter((x) => x != null);
  var id = (a) => a;
  var constant = (a, b) => a;
  var listRange = (min, max) => Array.from({ length: max - min + 1 }, (_, i) => i + min);
  function curry(func, arity = func.length) {
    const fn = function curried(...args) {
      if (args.length >= arity) {
        return func(...args);
      } else {
        const partial = function(...args2) {
          return curried(...args, ...args2);
        };
        return partial;
      }
    };
    return fn;
  }
  function parseNumeral(numOrString) {
    const asNumber = Number(numOrString);
    if (!isNaN(asNumber)) {
      return asNumber;
    }
    if (isNote(numOrString)) {
      return noteToMidi(numOrString);
    }
    throw new Error(`cannot parse as numeral: "${numOrString}"`);
  }
  function mapArgs(fn, mapFn) {
    return (...args) => fn(...args.map(mapFn));
  }
  function numeralArgs(fn) {
    return mapArgs(fn, parseNumeral);
  }
  var splitAt = function(index, value) {
    return [value.slice(0, index), value.slice(index)];
  };
  var zipWith = (f, xs, ys) => xs.map((n, i) => f(n, ys[i]));
  var pairs = function(xs) {
    const result = [];
    for (let i = 0;i < xs.length - 1; ++i) {
      result.push([xs[i], xs[i + 1]]);
    }
    return result;
  };
  var clamp = (num, min, max) => Math.min(Math.max(num, min), max);
  var solfeggio = ["Do", "Reb", "Re", "Mib", "Mi", "Fa", "Solb", "Sol", "Lab", "La", "Sib", "Si"];
  var indian = [
    "Sa",
    "Re",
    "Ga",
    "Ma",
    "Pa",
    "Dha",
    "Ni"
  ];
  var german = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Hb", "H"];
  var byzantine = [
    "Ni",
    "Pab",
    "Pa",
    "Voub",
    "Vou",
    "Ga",
    "Dib",
    "Di",
    "Keb",
    "Ke",
    "Zob",
    "Zo"
  ];
  var japanese = [
    "I",
    "Ro",
    "Ha",
    "Ni",
    "Ho",
    "He",
    "To"
  ];
  var english = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
  var sol2note = (n, notation = "letters") => {
    const pc = notation === "solfeggio" ? solfeggio : notation === "indian" ? indian : notation === "german" ? german : notation === "byzantine" ? byzantine : notation === "japanese" ? japanese : english;
    const note = pc[n % 12];
    const oct = Math.floor(n / 12) - 1;
    return note + oct;
  };
  function uniq(a) {
    let seen = {};
    return a.filter(function(item) {
      return seen.hasOwn(item) ? false : seen[item] = true;
    });
  }
  function uniqsort(a) {
    return a.sort().filter(function(item, pos, ary) {
      return !pos || item != ary[pos - 1];
    });
  }
  function uniqsortr(a) {
    return a.sort((x, y) => x.compare(y)).filter(function(item, pos, ary) {
      return !pos || item.ne(ary[pos - 1]);
    });
  }
  function objectMap(obj, fn) {
    if (Array.isArray(obj)) {
      return obj.map(fn);
    }
    return Object.fromEntries(Object.entries(obj).map(([k, v], i) => [k, fn(v, k, i)]));
  }
  function cycleToSeconds(cycle, cps) {
    return cycle / cps;
  }

  class ClockCollator {
    constructor({
      getTargetClockTime = getUnixTimeSeconds,
      weight = 16,
      offsetDelta = 0.005,
      checkAfterTime = 2,
      resetAfterTime = 8
    }) {
      this.offsetTime;
      this.timeAtPrevOffsetSample;
      this.prevOffsetTimes = [];
      this.getTargetClockTime = getTargetClockTime;
      this.weight = weight;
      this.offsetDelta = offsetDelta;
      this.checkAfterTime = checkAfterTime;
      this.resetAfterTime = resetAfterTime;
      this.reset = () => {
        this.prevOffsetTimes = [];
        this.offsetTime = null;
        this.timeAtPrevOffsetSample = null;
      };
    }
    calculateOffset(currentTime) {
      const targetClockTime = this.getTargetClockTime();
      const diffBetweenTimeSamples = targetClockTime - this.timeAtPrevOffsetSample;
      const newOffsetTime = targetClockTime - currentTime;
      if (diffBetweenTimeSamples > this.resetAfterTime) {
        this.reset();
      }
      if (this.offsetTime == null) {
        this.offsetTime = newOffsetTime;
      }
      this.prevOffsetTimes.push(newOffsetTime);
      if (this.prevOffsetTimes.length > this.weight) {
        this.prevOffsetTimes.shift();
      }
      if (this.timeAtPrevOffsetSample == null || diffBetweenTimeSamples > this.checkAfterTime) {
        this.timeAtPrevOffsetSample = targetClockTime;
        const rollingOffsetTime = averageArray(this.prevOffsetTimes);
        if (Math.abs(rollingOffsetTime - this.offsetTime) > this.offsetDelta) {
          this.offsetTime = rollingOffsetTime;
        }
      }
      return this.offsetTime;
    }
    calculateTimestamp(currentTime, targetTime) {
      return this.calculateOffset(currentTime) + targetTime;
    }
  }
  function getPerformanceTimeSeconds() {
    return performance.now() * 0.001;
  }
  function getUnixTimeSeconds() {
    return Date.now() * 0.001;
  }
  var keyAlias = new Map([
    ["control", "Control"],
    ["ctrl", "Control"],
    ["alt", "Alt"],
    ["shift", "Shift"],
    ["down", "ArrowDown"],
    ["up", "ArrowUp"],
    ["left", "ArrowLeft"],
    ["right", "ArrowRight"]
  ]);
  var keyState;
  function getCurrentKeyboardState() {
    if (keyState == null) {
      keyState = {};
      if (typeof window !== "undefined") {
        window.addEventListener("keydown", (event) => {
          keyState[event.key] = true;
        });
        window.addEventListener("keyup", (event) => {
          keyState[event.key] = false;
        });
      }
    }
    return { ...keyState };
  }
  function stringifyValues(value, compact = false) {
    return typeof value === "object" ? compact ? JSON.stringify(value).slice(1, -1).replaceAll('"', "").replaceAll(",", " ") : JSON.stringify(value) : value;
  }
  function throwUnknownArgs(name, args) {
    const nrArgs = Object.entries(args).length;
    if (nrArgs > 0) {
      const unknownArgs = Object.entries(args).map(([key, value]) => `${key}: ${value}`).join(", ");
      throw new Error(`${name}: Unknown argument${nrArgs !== 1 ? "s" : ""} { ${unknownArgs} }`);
    }
  }

  // vendor/strudel/pattern/fraction.mjs
  Fraction.prototype.sam = function() {
    return this.floor();
  };
  Fraction.prototype.nextSam = function() {
    return this.sam().add(1);
  };
  Fraction.prototype.wholeCycle = function() {
    return new TimeSpan(this.sam(), this.nextSam());
  };
  Fraction.prototype.cyclePos = function() {
    return this.sub(this.sam());
  };
  Fraction.prototype.lt = function(other) {
    return this.compare(other) < 0;
  };
  Fraction.prototype.gt = function(other) {
    return this.compare(other) > 0;
  };
  Fraction.prototype.lte = function(other) {
    return this.compare(other) <= 0;
  };
  Fraction.prototype.gte = function(other) {
    return this.compare(other) >= 0;
  };
  Fraction.prototype.eq = function(other) {
    return this.compare(other) == 0;
  };
  Fraction.prototype.ne = function(other) {
    return this.compare(other) != 0;
  };
  Fraction.prototype.max = function(other) {
    return this.gt(other) ? this : other;
  };
  Fraction.prototype.maximum = function(...others) {
    others = others.map((x) => new Fraction(x));
    return others.reduce((max, other) => other.max(max), this);
  };
  Fraction.prototype.min = function(other) {
    return this.lt(other) ? this : other;
  };
  Fraction.prototype.mulmaybe = function(other) {
    return other !== undefined ? this.mul(other) : undefined;
  };
  Fraction.prototype.divmaybe = function(other) {
    return other !== undefined ? this.div(other) : undefined;
  };
  Fraction.prototype.addmaybe = function(other) {
    return other !== undefined ? this.add(other) : undefined;
  };
  Fraction.prototype.submaybe = function(other) {
    return other !== undefined ? this.sub(other) : undefined;
  };
  Fraction.prototype.show = function() {
    return this.s * this.n + "/" + this.d;
  };
  Fraction.prototype.or = function(other) {
    return this.eq(0) ? other : this;
  };
  var fraction = (n) => {
    if (typeof n === "number") {}
    return Fraction(n);
  };
  var gcd2 = (...fractions) => {
    fractions = removeUndefineds(fractions);
    if (fractions.length === 0) {
      return;
    }
    return fractions.reduce((gcd, fraction) => gcd.gcd(fraction), fraction(1));
  };
  var lcm = (...fractions) => {
    fractions = removeUndefineds(fractions);
    if (fractions.length === 0) {
      return;
    }
    const x = fractions.pop();
    return fractions.reduce((lcm, fraction) => lcm === undefined || fraction === undefined ? undefined : lcm.lcm(fraction), x);
  };
  var isFraction = (x) => x instanceof Fraction;
  fraction._original = Fraction;
  var fraction_default = fraction;

  // vendor/strudel/pattern/hap.mjs
  class Hap {
    constructor(whole, part, value, context = {}, stateful = false) {
      this.whole = whole;
      this.part = part;
      this.value = value;
      this.context = context;
      this.stateful = stateful;
      if (stateful) {
        console.assert(typeof this.value === "function", "Stateful values must be functions");
      }
    }
    get duration() {
      let duration;
      if (typeof this.value?.duration === "number") {
        duration = fraction_default(this.value.duration);
      } else {
        duration = this.whole.end.sub(this.whole.begin);
      }
      if (typeof this.value?.clip === "number") {
        return duration.mul(this.value.clip);
      }
      return duration;
    }
    get endClipped() {
      return this.whole.begin.add(this.duration);
    }
    isActive(currentTime) {
      return this.whole.begin <= currentTime && this.endClipped >= currentTime;
    }
    isInPast(currentTime) {
      return currentTime > this.endClipped;
    }
    isInNearPast(margin, currentTime) {
      return currentTime - margin <= this.endClipped;
    }
    isInFuture(currentTime) {
      return currentTime < this.whole.begin;
    }
    isInNearFuture(margin, currentTime) {
      return currentTime < this.whole.begin && currentTime > this.whole.begin - margin;
    }
    isWithinTime(min, max) {
      return this.whole.begin <= max && this.endClipped >= min;
    }
    wholeOrPart() {
      return this.whole ? this.whole : this.part;
    }
    withSpan(func) {
      const whole = this.whole ? func(this.whole) : undefined;
      return new Hap(whole, func(this.part), this.value, this.context);
    }
    withValue(func) {
      return new Hap(this.whole, this.part, func(this.value), this.context);
    }
    hasOnset() {
      return this.whole != null && this.whole.begin.equals(this.part.begin);
    }
    hasTag(tag) {
      return this.context.tags?.includes(tag);
    }
    resolveState(state) {
      if (this.stateful && this.hasOnset()) {
        console.log("stateful");
        const func = this.value;
        const [newState, newValue] = func(state);
        return [newState, new Hap(this.whole, this.part, newValue, this.context, false)];
      }
      return [state, this];
    }
    spanEquals(other) {
      return this.whole == undefined && other.whole == undefined || this.whole.equals(other.whole);
    }
    equals(other) {
      return this.spanEquals(other) && this.part.equals(other.part) && this.value === other.value;
    }
    show(compact = false) {
      const value = typeof this.value === "object" ? compact ? JSON.stringify(this.value).slice(1, -1).replaceAll('"', "").replaceAll(",", " ") : JSON.stringify(this.value) : this.value;
      let spans = "";
      if (this.whole == undefined) {
        spans = "~" + this.part.show;
      } else {
        let is_whole = this.whole.begin.equals(this.part.begin) && this.whole.end.equals(this.part.end);
        if (!this.whole.begin.equals(this.part.begin)) {
          spans = this.whole.begin.show() + " ⇜ ";
        }
        if (!is_whole) {
          spans += "(";
        }
        spans += this.part.show();
        if (!is_whole) {
          spans += ")";
        }
        if (!this.whole.end.equals(this.part.end)) {
          spans += " ⇝ " + this.whole.end.show();
        }
      }
      return "[ " + spans + " | " + value + " ]";
    }
    showWhole(compact = false) {
      return `${this.whole == undefined ? "~" : this.whole.show()}: ${stringifyValues(this.value, compact)}`;
    }
    combineContext(b) {
      const a = this;
      return { ...a.context, ...b.context, locations: (a.context.locations || []).concat(b.context.locations || []) };
    }
    setContext(context) {
      return new Hap(this.whole, this.part, this.value, context);
    }
    withContext(f) {
      return new Hap(this.whole, this.part, this.value, f(this.context));
    }
    ensureObjectValue() {
      if (typeof this.value !== "object") {
        throw new Error(`expected hap.value to be an object, but got "${this.value}". Hint: append .note() or .s() to the end`, "error");
      }
    }
  }
  var hap_default = Hap;

  // vendor/strudel/pattern/state.mjs
  class State {
    constructor(span, controls = {}) {
      this.span = span;
      this.controls = controls;
    }
    setSpan(span) {
      return new State(span, this.controls);
    }
    withSpan(func) {
      return this.setSpan(func(this.span));
    }
    setControls(controls) {
      return new State(this.span, { ...this.controls, ...controls });
    }
  }
  var state_default = State;

  // vendor/strudel/pattern/drawLine.mjs
  function drawLine(pat, chars = 60) {
    let cycle = 0;
    let pos = fraction_default(0);
    let lines = [""];
    let emptyLine = "";
    while (lines[0].length < chars) {
      const haps = pat.queryArc(cycle, cycle + 1);
      const durations = haps.filter((hap) => hap.hasOnset()).map((hap) => hap.duration);
      const charFraction = gcd2(...durations);
      const totalSlots = charFraction.inverse();
      lines = lines.map((line) => line + "|");
      emptyLine += "|";
      for (let i = 0;i < totalSlots; i++) {
        const [begin, end] = [pos, pos.add(charFraction)];
        const matches = haps.filter((hap) => hap.whole.begin.lte(begin) && hap.whole.end.gte(end));
        const missingLines = matches.length - lines.length;
        if (missingLines > 0) {
          lines = lines.concat(Array(missingLines).fill(emptyLine));
        }
        lines = lines.map((line, i) => {
          const hap = matches[i];
          if (hap) {
            const isOnset = hap.whole.begin.eq(begin);
            const char = isOnset ? "" + hap.value : "-";
            return line + char;
          }
          return line + ".";
        });
        emptyLine += ".";
        pos = pos.add(charFraction);
      }
      cycle++;
    }
    return lines.join(`
`);
  }
  var drawLine_default = drawLine;

  // vendor/strudel/pattern/pattern.mjs
  function isPattern(thing) {
    const is = thing instanceof Pattern || thing?._Pattern;
    return is;
  }

  class Pattern {
    constructor(query, steps = undefined) {
      this.query = query;
      this._Pattern = true;
      this._steps = steps;
    }
    get _steps() {
      return this.__steps;
    }
    set _steps(steps) {
      this.__steps = steps === undefined ? undefined : fraction_default(steps);
    }
    _processParts() {
      return this.withHap((hap) => hap.withContext((c) => ({ ...c, processParts: true })));
    }
    setSteps(steps) {
      this._steps = steps;
      return this;
    }
    withSteps(f) {
      return new Pattern(this.query, this._steps === undefined ? undefined : f(this._steps));
    }
    get hasSteps() {
      return this._steps !== undefined;
    }
    withValue(func) {
      const result = new Pattern((state) => this.query(state).map((hap) => hap.withValue(func)));
      result._steps = this._steps;
      return result;
    }
    withState(func) {
      return new Pattern((state) => this.query(func(state)));
    }
    fmap(func) {
      return this.withValue(func);
    }
    appWhole(whole_func, pat_val) {
      const pat_func = this;
      const query = function(state) {
        const hap_funcs = pat_func.query(state);
        const hap_vals = pat_val.query(state);
        const apply = function(hap_func, hap_val) {
          const s = hap_func.part.intersection(hap_val.part);
          if (s == undefined) {
            return;
          }
          return new hap_default(whole_func(hap_func.whole, hap_val.whole), s, hap_func.value(hap_val.value), hap_val.combineContext(hap_func));
        };
        return hap_funcs.flatMap((hap_func) => removeUndefineds(hap_vals.map((hap_val) => apply(hap_func, hap_val))));
      };
      return new Pattern(query);
    }
    appBoth(pat_val) {
      const pat_func = this;
      const whole_func = function(span_a, span_b) {
        if (span_a == undefined || span_b == undefined) {
          return;
        }
        return span_a.intersection_e(span_b);
      };
      const result = pat_func.appWhole(whole_func, pat_val);
      result._steps = lcm(pat_val._steps, pat_func._steps);
      return result;
    }
    appLeft(pat_val) {
      const pat_func = this;
      const query = function(state) {
        const haps = [];
        for (const hap_func of pat_func.query(state)) {
          const hap_vals = pat_val.query(state.setSpan(hap_func.wholeOrPart()));
          for (const hap_val of hap_vals) {
            const new_whole = hap_func.whole;
            const new_part = hap_func.part.intersection(hap_val.part);
            if (new_part) {
              const new_value = hap_func.value(hap_val.value);
              const new_context = hap_val.combineContext(hap_func);
              const hap = new hap_default(new_whole, new_part, new_value, new_context);
              haps.push(hap);
            }
          }
        }
        return haps;
      };
      const result = new Pattern(query);
      result._steps = this._steps;
      return result;
    }
    appRight(pat_val) {
      const pat_func = this;
      const query = function(state) {
        const haps = [];
        for (const hap_val of pat_val.query(state)) {
          const hap_funcs = pat_func.query(state.setSpan(hap_val.wholeOrPart()));
          for (const hap_func of hap_funcs) {
            const new_whole = hap_val.whole;
            const new_part = hap_func.part.intersection(hap_val.part);
            if (new_part) {
              const new_value = hap_func.value(hap_val.value);
              const new_context = hap_val.combineContext(hap_func);
              const hap = new hap_default(new_whole, new_part, new_value, new_context);
              haps.push(hap);
            }
          }
        }
        return haps;
      };
      const result = new Pattern(query);
      result._steps = pat_val._steps;
      return result;
    }
    bindWhole(choose_whole, func) {
      const pat_val = this;
      const query = function(state) {
        const withWhole = function(a, b) {
          return new hap_default(choose_whole(a.whole, b.whole), b.part, b.value, {
            ...a.context,
            ...b.context,
            locations: (a.context.locations || []).concat(b.context.locations || [])
          });
        };
        const match = function(a) {
          return func(a.value).query(state.setSpan(a.part)).map((b) => withWhole(a, b));
        };
        return pat_val.query(state).flatMap((a) => match(a));
      };
      return new Pattern(query);
    }
    bind(func) {
      const whole_func = function(a, b) {
        if (a == undefined || b == undefined) {
          return;
        }
        return a.intersection_e(b);
      };
      return this.bindWhole(whole_func, func);
    }
    join() {
      return this.bind(id);
    }
    outerBind(func) {
      return this.bindWhole((a) => a, func).setSteps(this._steps);
    }
    outerJoin() {
      return this.outerBind(id);
    }
    innerBind(func) {
      return this.bindWhole((_, b) => b, func);
    }
    innerJoin() {
      return this.innerBind(id);
    }
    resetJoin(restart = false) {
      const pat_of_pats = this;
      return new Pattern((state) => {
        return pat_of_pats.discreteOnly().query(state).flatMap((outer_hap) => {
          return outer_hap.value.late(restart ? outer_hap.whole.begin : outer_hap.whole.begin.cyclePos()).query(state).map((inner_hap) => new hap_default(inner_hap.whole ? inner_hap.whole.intersection(outer_hap.whole) : undefined, inner_hap.part.intersection(outer_hap.part), inner_hap.value).setContext(outer_hap.combineContext(inner_hap))).filter((hap) => hap.part);
        });
      });
    }
    restartJoin() {
      return this.resetJoin(true);
    }
    squeezeJoin() {
      const pat_of_pats = this;
      function query(state) {
        const haps = pat_of_pats.discreteOnly().query(state);
        function flatHap(outerHap) {
          const inner_pat = outerHap.value._focusSpan(outerHap.wholeOrPart());
          const innerHaps = inner_pat.query(state.setSpan(outerHap.part));
          function munge(outer, inner) {
            let whole = undefined;
            if (inner.whole && outer.whole) {
              whole = inner.whole.intersection(outer.whole);
              if (!whole) {
                return;
              }
            }
            const part = inner.part.intersection(outer.part);
            if (!part) {
              return;
            }
            const context = inner.combineContext(outer);
            return new hap_default(whole, part, inner.value, context);
          }
          return innerHaps.map((innerHap) => munge(outerHap, innerHap));
        }
        const result = haps.flatMap(flatHap);
        return result.filter((x) => x);
      }
      return new Pattern(query);
    }
    squeezeBind(func) {
      return this.fmap(func).squeezeJoin();
    }
    polyJoin = function() {
      const pp = this;
      return pp.fmap((p) => p.extend(pp._steps.div(p._steps))).outerJoin();
    };
    polyBind(func) {
      return this.fmap(func).polyJoin();
    }
    queryArc(begin, end, controls = {}) {
      if (controls.propagateExceptions) {
        return this.query(new state_default(new timespan_default(begin, end), controls));
      } else {
        try {
          return this.query(new state_default(new timespan_default(begin, end), controls));
        } catch (err) {
          errorLogger(err, "query");
          return [];
        }
      }
    }
    splitQueries() {
      const pat = this;
      const q = (state) => {
        return state.span.spanCycles.flatMap((subspan) => pat.query(state.setSpan(subspan)));
      };
      return new Pattern(q);
    }
    withQuerySpan(func) {
      return new Pattern((state) => this.query(state.withSpan(func)));
    }
    withQuerySpanMaybe(func) {
      const pat = this;
      return new Pattern((state) => {
        const newState = state.withSpan(func);
        if (!newState.span) {
          return [];
        }
        return pat.query(newState);
      });
    }
    withQueryTime(func) {
      return new Pattern((state) => this.query(state.withSpan((span) => span.withTime(func))));
    }
    withHapSpan(func) {
      return new Pattern((state) => this.query(state).map((hap) => hap.withSpan(func)));
    }
    withHapTime(func) {
      return this.withHapSpan((span) => span.withTime(func));
    }
    withHaps(func) {
      const result = new Pattern((state) => func(this.query(state), state));
      result._steps = this._steps;
      return result;
    }
    withHap(func) {
      return this.withHaps((haps) => haps.map(func));
    }
    setContext(context) {
      return this.withHap((hap) => hap.setContext(context));
    }
    withContext(func) {
      const result = this.withHap((hap) => hap.setContext(func(hap.context)));
      if (this.__pure !== undefined) {
        result.__pure = this.__pure;
        result.__pure_loc = this.__pure_loc;
      }
      return result;
    }
    stripContext() {
      return this.withHap((hap) => hap.setContext({}));
    }
    withLoc(start, end) {
      const location = {
        start,
        end
      };
      const result = this.withContext((context) => {
        const locations = (context.locations || []).concat([location]);
        return { ...context, locations };
      });
      if (this.__pure) {
        result.__pure = this.__pure;
        result.__pure_loc = location;
      }
      return result;
    }
    filterHaps(hap_test) {
      return new Pattern((state) => this.query(state).filter(hap_test));
    }
    filterValues(value_test) {
      return new Pattern((state) => this.query(state).filter((hap) => value_test(hap.value))).setSteps(this._steps);
    }
    removeUndefineds() {
      return this.filterValues((val) => val != null);
    }
    onsetsOnly() {
      return this.filterHaps((hap) => hap.hasOnset());
    }
    discreteOnly() {
      return this.filterHaps((hap) => hap.whole);
    }
    defragmentHaps() {
      const pat = this.discreteOnly();
      return pat.withHaps((haps) => {
        const result = [];
        for (let i = 0;i < haps.length; ++i) {
          let searching = true;
          let a = haps[i];
          while (searching) {
            const a_value = JSON.stringify(haps[i].value);
            let found = false;
            for (let j = i + 1;j < haps.length; j++) {
              const b = haps[j];
              if (a.whole.equals(b.whole)) {
                if (a.part.begin.eq(b.part.end)) {
                  if (a_value === JSON.stringify(b.value)) {
                    a = new hap_default(a.whole, new timespan_default(b.part.begin, a.part.end), a.value);
                    haps.splice(j, 1);
                    found = true;
                    break;
                  }
                } else if (b.part.begin.eq(a.part.end)) {
                  if (a_value == JSON.stringify(b.value)) {
                    a = new hap_default(a.whole, new timespan_default(a.part.begin, b.part.end), a.value);
                    haps.splice(j, 1);
                    found = true;
                    break;
                  }
                }
              }
            }
            searching = found;
          }
          result.push(a);
        }
        return result;
      });
    }
    firstCycle(with_context = false) {
      return this.firstNCycles(1, with_context);
    }
    firstNCycles(n, with_context = false) {
      let self = this;
      if (!with_context) {
        self = self.stripContext();
      }
      return self.query(new state_default(new timespan_default(fraction_default(0), fraction_default(n))));
    }
    get firstCycleValues() {
      return this.firstCycle().map((hap) => hap.value);
    }
    get showFirstCycle() {
      return this.firstCycle().map((hap) => `${hap.value}: ${hap.whole.begin.toFraction()} - ${hap.whole.end.toFraction()}`);
    }
    sortHapsByPart() {
      return this.withHaps((haps) => haps.sort((a, b) => a.part.begin.sub(b.part.begin).or(a.part.end.sub(b.part.end)).or(a.whole.begin.sub(b.whole.begin).or(a.whole.end.sub(b.whole.end)))));
    }
    asNumber() {
      return this.fmap(parseNumeral);
    }
    onSchedule(onSchedule, dominant = true) {
      return this.withHap((hap) => hap.setContext({
        ...hap.context,
        onSchedule: (scheduleHap, t, cps) => {
          hap.context.onSchedule?.(scheduleHap, t, cps);
          onSchedule(scheduleHap, t, cps);
        },
        dominantSchedule: hap.context.dominantSchedule || dominant
      }));
    }
    log(func = (hap) => `[hap] ${hap.showWhole(true)}`, getData = (hap) => ({ hap })) {
      return this.onSchedule((...args) => {
        logger(func(...args), undefined, getData(...args));
      }, false);
    }
    logValues(func = (value) => `[hap] ${stringifyValues(value, true)}`) {
      return this.log((hap) => func(hap.value));
    }
    drawLine() {
      console.log(drawLine_default(this));
      return this;
    }
    unjoin(pieces, func = id) {
      return pieces.withHap((hap) => hap.withValue((v) => v ? func(this.ribbon(hap.whole.begin, hap.whole.duration)) : this));
    }
    into(pieces, func) {
      return this.unjoin(pieces, func).innerJoin();
    }
  }

  // vendor/strudel/pattern/atoms.mjs
  var gap = (steps) => new Pattern(() => [], steps);
  var silence = gap(1);
  var nothing = gap(0);
  function pure(value) {
    function query(state) {
      return state.span.spanCycles.map((subspan) => new hap_default(fraction_default(subspan.begin).wholeCycle(), subspan, value));
    }
    const result = new Pattern(query, 1);
    result.__pure = value;
    return result;
  }
  function steady(value) {
    return new Pattern((state) => [new hap_default(undefined, state.span, value)]);
  }
  var stringParser;
  var setStringParser = (parser) => stringParser = parser;
  function reify(thing) {
    if (isPattern(thing)) {
      return thing;
    }
    if (stringParser && typeof thing === "string") {
      return stringParser(thing);
    }
    return pure(thing);
  }

  // vendor/strudel/pattern/register.mjs
  var strudelScope = {};
  function parseConfigArguments(config, ...args) {
    if (typeof config === "object") {
      return config;
    } else {
      return {
        patternify: config,
        preserveSteps: args[0],
        join: args[1]
      };
    }
  }
  function register(name, func, config = {}, ...configArgs) {
    checkNameIsNotPattern(name);
    const {
      patternify = true,
      preserveSteps = false,
      join = (x) => x.innerJoin(),
      ...rest
    } = parseConfigArguments(config, ...configArgs);
    throwUnknownArgs(`register('${name}')`, rest);
    const arity = func.length;
    let pfunc = patternify ? makeJoinedPatternFunction(func, join) : makeUnjoinedPatternFunction(func);
    let rawFunc = arity > 1 ? func : undefined;
    if (preserveSteps) {
      pfunc = preservePatternSteps(pfunc);
      if (rawFunc !== undefined) {
        rawFunc = preservePatternSteps(rawFunc);
      }
    }
    const curried = curryPattern(pfunc, arity);
    if (Array.isArray(name)) {
      const result = {};
      for (const alias of name) {
        checkNameIsNotPattern(alias);
        assignToPrototype(alias, rawFunc, pfunc, curried, arity);
        result[alias] = curried;
      }
      return result;
    } else {
      assignToPrototype(name, rawFunc, pfunc, curried, arity);
      return curried;
    }
  }
  function checkNameIsNotPattern(name) {
    if (isPattern(name)) {
      throw new Error(`Name argument for register is a pattern, try using single quotes ('name') instead of double quotes ("name")`);
    }
  }
  function assignToPrototype(name, rawFunc, pfunc, curried, arity) {
    Pattern.prototype[name] = enforceArity(name, pfunc, arity);
    strudelScope[name] = curried;
    if (rawFunc !== undefined) {
      Pattern.prototype["_" + name] = enforceArity(name, rawFunc, arity);
    }
  }
  function enforceArity(name, func, arity) {
    arity--;
    return function(...args) {
      if (arity !== args.length) {
        throw new Error(`.${name}() expects ${arity} inputs but got ${args.length}.`);
      }
      return func(...mergePatternWithArgs(this, args));
    };
  }
  function preservePatternSteps(func) {
    return function(...args) {
      const pat = getPatternFromArgs(args);
      const result = func(...args);
      result._steps = pat._steps;
      return result;
    };
  }
  function getPatternFromArgs(args) {
    return args[args.length - 1];
  }
  function splitPatternFromArgs(args) {
    return [args[args.length - 1], args.slice(0, -1)];
  }
  function mergePatternWithArgs(pat, args) {
    return [...args, pat];
  }
  function curryPattern(func, arity) {
    const wrapped = function(...args) {
      const pat = args[args.length - 1];
      const firstArgs = args.slice(0, -1);
      return func(...mergePatternWithArgs(pat, firstArgs));
    };
    return curry(wrapped, arity);
  }
  function makeUnjoinedPatternFunction(func) {
    return function(...rawArgs) {
      return func(...rawArgs.map(reify));
    };
  }
  function makeJoinedPatternFunction(func, join) {
    const arity = func.length;
    return function(...rawArgs) {
      const [pat, args] = splitPatternFromArgs(rawArgs.map(reify));
      let result;
      if (arity === 1) {
        result = func(pat);
      } else if (args.every((arg) => arg.__pure != null)) {
        const pureArgs = args.map((arg) => arg.__pure);
        const pureLocs = args.filter((arg) => arg.__pure_loc).map((arg) => arg.__pure_loc);
        result = func(...mergePatternWithArgs(pat, pureArgs));
        result = result.withContext((context) => {
          const locations = (context.locations || []).concat(pureLocs);
          return { ...context, locations };
        });
      } else {
        const [left, ...right] = args;
        let mapFn = (...mapFnArgs) => {
          return func(...mergePatternWithArgs(pat, mapFnArgs));
        };
        mapFn = curry(mapFn, arity - 1);
        result = join(right.reduce((acc, p) => acc.appLeft(p), left.fmap(mapFn)));
      }
      return result;
    };
  }

  // vendor/strudel/pattern/composers.mjs
  function stack(...pats) {
    pats = pats.map((pat) => Array.isArray(pat) ? sequence(...pat) : reify(pat));
    const query = (state) => pats.flatMap((pat) => {
      if (state.controls.propagateExceptions) {
        return pat.query(state);
      } else {
        try {
          return pat.query(state);
        } catch (e) {
          errorLogger(e);
          return [];
        }
      }
    });
    const result = new Pattern(query);
    result._steps = lcm(...pats.map((pat) => pat._steps));
    return result;
  }
  var polyrhythm = stack;
  var pr = stack;
  function sequenceP(pats) {
    let result = pure([]);
    for (const pat of pats) {
      result = result.bind((list) => pat.fmap((v) => list.concat([v])));
    }
    return result;
  }
  function sequence(...pats) {
    return fastcat(...pats);
  }
  function seq(...pats) {
    return fastcat(...pats);
  }
  function slowcat(...pats) {
    pats = pats.map((pat) => Array.isArray(pat) ? fastcat(...pat) : reify(pat));
    if (!pats.length) {
      return silence;
    } else if (pats.length == 1) {
      return pats[0];
    }
    const query = function(state) {
      const span = state.span;
      const pat_n = _mod(span.begin.sam(), pats.length);
      const pat = pats[pat_n];
      const offset = span.begin.floor().sub(span.begin.div(pats.length).floor());
      return pat.withHapTime((t) => t.add(offset)).query(state.setSpan(span.withTime((t) => t.sub(offset))));
    };
    const steps = lcm(...pats.map((x) => x._steps));
    return new Pattern(query).splitQueries().setSteps(steps);
  }
  function slowcatPrime(...pats) {
    if (!pats.length) {
      return silence;
    }
    pats = pats.map(reify);
    const query = function(state) {
      const pat_n = _mod(Math.floor(state.span.begin), pats.length);
      const pat = pats[pat_n];
      return pat.query(state);
    };
    return new Pattern(query).splitQueries();
  }
  function cat(...pats) {
    return slowcat(...pats);
  }
  function seqPLoop(...parts) {
    let total = fraction_default(0);
    const pats = [];
    for (let part of parts) {
      if (part.length == 2) {
        part.unshift(total);
      }
      total = part[1];
    }
    return stack(...parts.map(([start, stop, pat]) => pure(reify(pat)).compress(fraction_default(start).div(total), fraction_default(stop).div(total)))).slow(total).innerJoin();
  }
  function fastcat(...pats) {
    let result = slowcat(...pats);
    if (pats.length > 1) {
      result = result._fast(pats.length);
      result._steps = pats.length;
    }
    if (pats.length == 1 && pats[0].__steps_source) {
      pats._steps = pats[0]._steps;
    }
    return result;
  }
  var parray = (pats) => {
    const pack = (...xs) => xs;
    let acc = pure(curry(pack, pats.length));
    for (const p of pats)
      acc = acc.appBoth(reify(p));
    return acc;
  };
  var multiPatternFunctions = {
    stack,
    sequence,
    seq,
    cat,
    fastcat,
    slowcat,
    slowcatPrime
  };
  for (const [name, func] of Object.entries(multiPatternFunctions)) {
    Pattern.prototype[name] = function(...pats) {
      return func(this, ...pats);
    };
  }

  // vendor/strudel/pattern/time-structure.mjs
  var compress = register("compress", function(b, e, pat) {
    b = fraction_default(b);
    e = fraction_default(e);
    if (b.gt(e) || b.gt(1) || e.gt(1) || b.lt(0) || e.lt(0)) {
      return silence;
    }
    return pat._fastGap(fraction_default(1).div(e.sub(b)))._late(b);
  });
  var { compressSpan, compressspan } = register(["compressSpan", "compressspan"], function(span, pat) {
    return pat._compress(span.begin, span.end);
  });
  var { fastGap, fastgap } = register(["fastGap", "fastgap"], function(factor, pat) {
    const qf = function(span) {
      const cycle = span.begin.sam();
      const bpos = span.begin.sub(cycle).mul(factor).min(1);
      const epos = span.end.sub(cycle).mul(factor).min(1);
      if (bpos >= 1) {
        return;
      }
      return new timespan_default(cycle.add(bpos), cycle.add(epos));
    };
    const ef = function(hap) {
      const begin = hap.part.begin;
      const end = hap.part.end;
      const cycle = begin.sam();
      const beginPos = begin.sub(cycle).div(factor).min(1);
      const endPos = end.sub(cycle).div(factor).min(1);
      const newPart = new timespan_default(cycle.add(beginPos), cycle.add(endPos));
      const newWhole = !hap.whole ? undefined : new timespan_default(newPart.begin.sub(begin.sub(hap.whole.begin).div(factor)), newPart.end.add(hap.whole.end.sub(end).div(factor)));
      return new hap_default(newWhole, newPart, hap.value, hap.context);
    };
    return pat.withQuerySpanMaybe(qf).withHap(ef).splitQueries();
  });
  var focus = register("focus", function(b, e, pat) {
    b = fraction_default(b);
    e = fraction_default(e);
    return pat._early(b.sam())._fast(fraction_default(1).div(e.sub(b)))._late(b);
  });
  var { focusSpan, focusspan } = register(["focusSpan", "focusspan"], function(span, pat) {
    return pat._focus(span.begin, span.end);
  });
  var ply = register("ply", function(factor, pat) {
    const result = pat.fmap((x) => pure(x)._fast(factor)).squeezeJoin();
    result._steps = fraction_default(factor).mulmaybe(pat._steps);
    return result;
  });
  var fast = register("fast", function(factor, pat) {
    if (factor === 0) {
      return silence;
    }
    factor = fraction_default(factor);
    const fastQuery = pat.withQueryTime((t) => t.mul(factor));
    return fastQuery.withHapTime((t) => t.div(factor)).setSteps(pat._steps);
  }, { preserveSteps: true });
  var { slow, sparsity } = register(["slow", "sparsity"], function(factor, pat) {
    if (factor === 0) {
      return silence;
    }
    return pat._fast(fraction_default(1).div(factor));
  });
  var inside = register("inside", function(factor, f, pat) {
    return f(pat._slow(factor))._fast(factor);
  });
  var outside = register("outside", function(factor, f, pat) {
    return f(pat._fast(factor))._slow(factor);
  });
  var lastOf = register("lastOf", function(n, func, pat) {
    const pats = Array(n - 1).fill(pat);
    pats.push(func(pat));
    return slowcatPrime(...pats);
  });
  var { firstOf, every } = register(["firstOf", "every"], function(n, func, pat) {
    const pats = Array(n - 1).fill(pat);
    pats.unshift(func(pat));
    return slowcatPrime(...pats);
  });
  Pattern.prototype.layer = function(...funcs) {
    return stack(...funcs.map((func) => func(this)));
  };
  Pattern.prototype.superimpose = function(...funcs) {
    return this.stack(...funcs.map((func) => func(this)));
  };
  var apply = register("apply", function(func, pat) {
    return func(pat);
  });
  var early = register("early", function(offset, pat) {
    offset = fraction_default(offset);
    return pat.withQueryTime((t) => t.add(offset)).withHapTime((t) => t.sub(offset));
  }, { preserveSteps: true });
  var late = register("late", function(offset, pat) {
    offset = fraction_default(offset);
    return pat._early(fraction_default(0).sub(offset));
  }, { preserveSteps: true });
  var zoom = register("zoom", function(s, e, pat) {
    e = fraction_default(e);
    s = fraction_default(s);
    if (s.gte(e)) {
      return nothing;
    }
    const d = e.sub(s);
    const steps = pat._steps?.mulmaybe(d);
    return pat.withQuerySpan((span) => span.withCycle((t) => t.mul(d).add(s))).withHapSpan((span) => span.withCycle((t) => t.sub(s).div(d))).splitQueries().setSteps(steps);
  });
  var { zoomArc, zoomarc } = register(["zoomArc", "zoomarc"], function(a, pat) {
    return pat.zoom(a.begin, a.end);
  });
  var bite = register("bite", (npat, ipat, pat) => {
    return ipat.fmap((i) => (n) => {
      const a = fraction_default(i).div(n).mod(1);
      const b = a.add(fraction_default(1).div(n));
      return pat.zoom(a, b);
    }).appLeft(npat).squeezeJoin();
  }, { patternify: false });
  var { isobite, cyclestruct, cycleStruct } = register(["isobite", "cyclestruct", "cycleStruct"], (structure, pat) => {
    const structPat = new Pattern((state) => {
      const haps_cycle = structure.withQuerySpan((span) => span.begin.wholeCycle()).query(state).filter((hap) => hap.value != 0).sort((a, b) => a.whole.begin - b.whole.begin).map((hap, i) => hap.withValue((_) => i));
      const haps = [];
      for (const hap of haps_cycle) {
        const new_part = state.span.intersection(hap.part);
        if (new_part) {
          haps.push(new hap_default(hap.whole, new_part, hap.value, hap.context));
        }
      }
      return haps;
    }).splitQueries();
    const stepsPattern = new Pattern((state) => {
      const nrHaps = structure.withQuerySpan((span) => span.begin.wholeCycle()).query(state).filter((hap) => hap.value != 0).length;
      return [new hap_default(state.span.begin.wholeCycle(), state.span, nrHaps, {})];
    }).splitQueries();
    return pat.fast(stepsPattern).bite(stepsPattern, structPat);
  }, { patternify: false });
  var linger = register("linger", function(t, pat) {
    if (t == 0) {
      return silence;
    } else if (t < 0) {
      return pat._zoom(t.add(1), 1)._slow(t);
    }
    return pat._zoom(0, t)._slow(t);
  }, { preserveSteps: true });
  var { segment, seg } = register(["segment", "seg"], function(rate, pat) {
    return pat.struct(pure(true)._fast(rate)).setSteps(rate);
  });
  var swingBy = register("swingBy", (swing, n, pat) => pat.inside(n, late(stack(seq(0, silence), seq(silence, swing / 2).late(swing / 2)))));
  var swing = register("swing", (n, pat) => pat.swingBy(1 / 3, n));
  var { invert, inv } = register(["invert", "inv"], function(pat) {
    return pat.fmap((x) => !x);
  }, { preserveSteps: true });
  var when = register("when", function(on, func, pat) {
    return on ? func(pat) : pat;
  });
  var off = register("off", function(time_pat, func, pat) {
    return stack(pat, func(pat.late(time_pat)));
  });
  var brak = register("brak", function(pat) {
    return pat.when(slowcat(false, true), (x) => fastcat(x, silence)._late(0.25));
  });
  var rev = register("rev", function(pat) {
    const query = function(state) {
      const span = state.span;
      const cycle = span.begin.sam();
      const next_cycle = span.begin.nextSam();
      const reflect = function(to_reflect) {
        const reflected = to_reflect.withTime((time) => cycle.add(next_cycle.sub(time)));
        const tmp = reflected.begin;
        reflected.begin = reflected.end;
        reflected.end = tmp;
        return reflected;
      };
      const haps = pat.query(state.setSpan(reflect(span)));
      return haps.map((hap) => hap.withSpan(reflect));
    };
    return new Pattern(query).splitQueries();
  }, { patternify: false, preserveSteps: true });
  var revv = register("revv", function(pat) {
    const negateSpan = (span) => new timespan_default(fraction_default(0).sub(span.end), fraction_default(0).sub(span.begin));
    return pat.withQuerySpan(negateSpan).withHapSpan(negateSpan);
  });
  var pressBy = register("pressBy", function(r, pat) {
    return pat.fmap((x) => pure(x).compress(r, 1)).squeezeJoin();
  });
  var press = register("press", function(pat) {
    return pat._pressBy(0.5);
  });
  Pattern.prototype.hush = function() {
    return silence;
  };
  var palindrome = register("palindrome", function(pat) {
    return pat.lastOf(2, rev);
  }, { preserveSteps: true });
  var { echoWith, echowith, stutWith, stutwith } = register(["echoWith", "echowith", "stutWith", "stutwith"], function(times, time, func, pat) {
    return stack(...listRange(0, times - 1).map((i) => func(pat.late(fraction_default(time).mul(i)), i)));
  });
  var applyN = register("applyN", function(n, func, p) {
    let result = p;
    for (let i = 0;i < n; i++) {
      result = func(result);
    }
    return result;
  });
  var plyWith = register(["plyWith", "plywith"], function(factor, func, pat) {
    const result = pat.fmap((x) => cat(...listRange(0, factor - 1).map((i) => applyN(i, func, x)))._fast(factor)).squeezeJoin();
    result._steps = fraction_default(factor).mulmaybe(pat._steps);
    return result;
  });
  var plyForEach = register(["plyForEach", "plyforeach"], function(factor, func, pat) {
    const result = pat.fmap((x) => cat(cat(pure(x), ...listRange(1, factor - 1).map((i) => func(pure(x), i))))._fast(factor)).squeezeJoin();
    result._steps = fraction_default(factor).mulmaybe(pat._steps);
    return result;
  });
  var _iter = function(times, pat, back = false) {
    times = fraction_default(times);
    return slowcat(...listRange(0, times.sub(1)).map((i) => back ? pat.late(fraction_default(i).div(times)) : pat.early(fraction_default(i).div(times))));
  };
  var iter = register("iter", function(times, pat) {
    return _iter(times, pat, false);
  }, { preserveSteps: true });
  var { iterBack, iterback } = register(["iterBack", "iterback"], function(times, pat) {
    return _iter(times, pat, true);
  }, { preserveSteps: true });
  var { repeatCycles } = register("repeatCycles", function(n, pat) {
    return new Pattern(function(state) {
      const cycle = state.span.begin.sam();
      const source_cycle = cycle.div(n).sam();
      const delta = cycle.sub(source_cycle);
      state = state.withSpan((span) => span.withTime((spant) => spant.sub(delta)));
      return pat.query(state).map((hap) => hap.withSpan((span) => span.withTime((spant) => spant.add(delta))));
    }).splitQueries();
  }, { preserveSteps: true });
  var _chunk = function(n, func, pat, back = false, fast = false) {
    const binary = Array(n - 1).fill(false);
    binary.unshift(true);
    const binary_pat = _iter(n, sequence(...binary), !back);
    if (!fast) {
      pat = pat.repeatCycles(n);
    }
    return pat.when(binary_pat, func);
  };
  var { chunk, slowchunk, slowChunk } = register(["chunk", "slowchunk", "slowChunk"], function(n, func, pat) {
    return _chunk(n, func, pat, false, false);
  }, { preserveSteps: true });
  var { chunkBack, chunkback } = register(["chunkBack", "chunkback"], function(n, func, pat) {
    return _chunk(n, func, pat, true);
  }, { preserveSteps: true });
  var { fastchunk, fastChunk } = register(["fastchunk", "fastChunk"], function(n, func, pat) {
    return _chunk(n, func, pat, false, true);
  }, { preserveSteps: true });
  var { chunkinto, chunkInto } = register(["chunkinto", "chunkInto"], function(n, func, pat) {
    return pat.into(fastcat(true, ...Array(n - 1).fill(false))._iterback(n), func);
  });
  var { chunkbackinto, chunkBackInto } = register(["chunkbackinto", "chunkBackInto"], function(n, func, pat) {
    return pat.into(fastcat(true, ...Array(n - 1).fill(false))._iter(n)._early(1), func);
  });
  var bypass = register("bypass", function(on, pat) {
    on = Boolean(parseInt(on));
    return on ? silence : pat;
  }, { preserveSteps: true });
  var { ribbon, rib } = register(["ribbon", "rib"], (offset, cycles, pat) => pat.early(offset).restart(pure(1).slow(cycles)));
  Pattern.prototype.tag = function(tag) {
    return this.withContext((ctx) => ({ ...ctx, tags: (ctx.tags || []).concat([tag]) }));
  };
  var filter = register("filter", (test, pat) => pat.withHaps((haps) => haps.filter(test)));
  var filterWhen = register("filterWhen", (test, pat) => pat.filter((h) => test(h.whole.begin)));
  var within = register("within", (a, b, fn, pat) => stack(fn(pat.filterWhen((t) => t.cyclePos() >= a && t.cyclePos() <= b)), pat.filterWhen((t) => t.cyclePos() < a || t.cyclePos() > b)));
  var __beat = (join) => (t, div, pat) => {
    t = fraction_default(t).mod(div);
    div = fraction_default(div);
    const b = t.div(div);
    const e = t.add(1).div(div);
    return join(pat.fmap((x) => pure(x)._compress(b, e)));
  };
  var { beat } = register(["beat"], __beat((x) => x.innerJoin()));
  var _morph = (from, to, by) => {
    by = fraction_default(by);
    const dur = fraction_default(1).div(from.length);
    const positions = (list) => {
      const result = [];
      for (const [pos, value] of list.entries()) {
        if (value) {
          result.push([fraction_default(pos).div(list.length), value]);
        }
      }
      return result;
    };
    const arcs = zipWith(([posa, valuea], [posb, valueb]) => {
      const b = by.mul(posb - posa).add(posa);
      const e = b.add(dur);
      return new timespan_default(b, e);
    }, positions(from), positions(to));
    function query(state) {
      const cycle = state.span.begin.sam();
      const cycleArc = state.span.cycleArc();
      const result = [];
      for (const whole of arcs) {
        const part = whole.intersection(cycleArc);
        if (part !== undefined) {
          result.push(new hap_default(whole.withTime((x) => x.add(cycle)), part.withTime((x) => x.add(cycle)), true));
        }
      }
      return result;
    }
    return new Pattern(query).splitQueries();
  };
  var morph = (frompat, topat, bypat) => {
    frompat = reify(frompat);
    topat = reify(topat);
    bypat = reify(bypat);
    return frompat.innerBind((from) => topat.innerBind((to) => bypat.innerBind((by) => _morph(from, to, by))));
  };
  function groupHapsBy(eq, haps) {
    let groups = [];
    haps.forEach((hap) => {
      const match = groups.findIndex(([other]) => eq(hap, other));
      if (match === -1) {
        groups.push([hap]);
      } else {
        groups[match].push(hap);
      }
    });
    return groups;
  }
  var congruent = (a, b) => a.spanEquals(b);
  Pattern.prototype.collect = function() {
    return this.withHaps((haps) => groupHapsBy(congruent, haps).map((_haps) => new hap_default(_haps[0].whole, _haps[0].part, _haps, {})));
  };
  var arpWith = register("arpWith", (func, pat) => {
    return pat.collect().fmap((v) => reify(func(v))).innerJoin().withHap((h) => new hap_default(h.whole, h.part, h.value.value, h.combineContext(h.value)));
  });
  var arp = register("arp", (indices, pat) => pat.arpWith((haps) => reify(indices).fmap((i) => haps[_mod(i, haps.length)])), { patternify: false });

  // vendor/strudel/pattern/values.mjs
  var round = register("round", function(pat) {
    return pat.asNumber().fmap((v) => Math.round(v));
  });
  var floor = register("floor", function(pat) {
    return pat.asNumber().fmap((v) => Math.floor(v));
  });
  var log2 = register("log2", (pat) => pat.asNumber().fmap((v) => Math.log2(v)));
  var ceil = register("ceil", function(pat) {
    return pat.asNumber().fmap((v) => Math.ceil(v));
  });
  var toBipolar = register("toBipolar", function(pat) {
    return pat.fmap((x) => x * 2 - 1);
  });
  var fromBipolar = register("fromBipolar", function(pat) {
    return pat.fmap((x) => (x + 1) / 2);
  });
  var range = register("range", function(min, max, pat) {
    return pat.mul(max - min).add(min);
  });
  var rangex = register("rangex", function(min, max, pat) {
    return pat._range(Math.log(min), Math.log(max)).fmap(Math.exp);
  });
  var range2 = register("range2", function(min, max, pat) {
    return pat.fromBipolar()._range(min, max);
  });
  var ratio = register("ratio", (pat) => pat.fmap((v) => {
    if (!Array.isArray(v)) {
      return v;
    }
    return v.slice(1).reduce((acc, n) => acc / n, v[0]);
  }));

  // vendor/strudel/pattern/signal.mjs
  var signal = (func) => {
    const query = (state) => [new Hap(undefined, state.span, func(state.span.begin, state.controls))];
    return new Pattern(query);
  };
  var saw = signal((t) => _mod(t, 1));
  var saw2 = saw.toBipolar();
  var isaw = signal((t) => 1 - _mod(t, 1));
  var isaw2 = isaw.toBipolar();
  var sine2 = signal((t) => Math.sin(Math.PI * 2 * t));
  var sine = sine2.fromBipolar();
  var cosine = sine._early(fraction_default(1).div(4));
  var cosine2 = sine2._early(fraction_default(1).div(4));
  var square = signal((t) => Math.floor(_mod(t * 2, 2)));
  var square2 = square.toBipolar();
  var isquare = signal((t) => 1 - Math.floor(_mod(t * 2, 2)));
  var isquare2 = isquare.toBipolar();
  var tri = fastcat(saw, isaw);
  var tri2 = fastcat(saw2, isaw2);
  var itri = fastcat(isaw, saw);
  var itri2 = fastcat(isaw2, saw2);
  var time = signal(id);
  var _mouseY = 0;
  var _mouseX = 0;
  if (typeof window !== "undefined") {
    document.addEventListener("mousemove", (e) => {
      _mouseY = e.clientY / document.body.clientHeight;
      _mouseX = e.clientX / document.body.clientWidth;
    });
  }
  var mousey = signal(() => _mouseY);
  var mouseY = signal(() => _mouseY);
  var mousex = signal(() => _mouseX);
  var mouseX = signal(() => _mouseX);
  var _murmurHashFinalizer = (x) => {
    x |= 0;
    x ^= x >>> 16;
    x = Math.imul(x, 2246822507);
    x ^= x >>> 13;
    x = Math.imul(x, 3266489909);
    x ^= x >>> 16;
    return x >>> 0;
  };
  var _tToT = (t) => {
    return Math.floor(t * 536870912);
  };
  var _decorrelate = (T, i = 0, seed = 0) => {
    const lowBits = T >>> 0 >>> 0;
    const highBits = Math.floor(T / 4294967296) >>> 0;
    let key = lowBits ^ Math.imul(highBits ^ 2246822507, 3266489909);
    key ^= Math.imul(i ^ 2135587861, 2654435769);
    key ^= Math.imul(seed ^ 374761393, 668265261);
    return key >>> 0;
  };
  var randAt = (T, i = 0, seed = 0) => {
    return _murmurHashFinalizer(_decorrelate(T, i, seed)) / 4294967296;
  };
  var timeToRands = (t, n, seed = 0) => {
    const T = _tToT(t);
    if (n === 1) {
      return randAt(T, 0, seed);
    }
    const out = new Array(n);
    for (let i = 0;i < n; i++)
      out[i] = randAt(T, i, seed);
    return out;
  };
  var __xorwise = (x) => {
    const a = x << 13 ^ x;
    const b = a >> 17 ^ a;
    return b << 5 ^ b;
  };
  var __frac = (x) => x - Math.trunc(x);
  var __timeToIntSeed = (x) => __xorwise(Math.trunc(__frac(x / 300) * 536870912));
  var __intSeedToRand = (x) => x % 536870912 / 536870912;
  var __timeToRandsPrime = (seed, n) => {
    if (n === 1) {
      return Math.abs(__intSeedToRand(seed));
    }
    const result = [];
    for (let i = 0;i < n; i++) {
      result.push(__intSeedToRand(seed));
      seed = __xorwise(seed);
    }
    return result;
  };
  var __timeToRands = (t, n) => __timeToRandsPrime(__timeToIntSeed(t), n);
  var RNG_MODE = "legacy";
  var getRandsAtTime = (t, n = 1, seed = 0) => {
    return RNG_MODE === "legacy" ? __timeToRands(t + seed, n) : timeToRands(t, n, seed);
  };
  var useRNG = (mode = "legacy") => RNG_MODE = mode;
  var run = (n) => saw.range(0, n).round().segment(n);
  var binary = (n) => {
    const nBits = reify(n).log2().floor().add(1);
    return binaryN(n, nBits);
  };
  var binaryN = (n, nBits = 16) => {
    nBits = reify(nBits);
    const bitPos = run(nBits).mul(-1).add(nBits.sub(1));
    return reify(n).segment(nBits).brshift(bitPos).band(pure(1));
  };
  var binaryL = (n) => {
    const nBits = reify(n).log2().floor().add(1);
    return binaryNL(n, nBits);
  };
  var binaryNL = (n, nBits = 16) => {
    return reify(n).withValue((v) => (bits) => {
      const bList = [];
      for (let i = bits - 1;i >= 0; i--) {
        bList.push(v >> i & 1);
      }
      return bList;
    }).appLeft(reify(nBits));
  };
  var randL = (n) => {
    return signal((t, controls) => (nVal) => getRandsAtTime(t, nVal, controls.randSeed).map(Math.abs)).appLeft(reify(n));
  };
  var randrun = (n) => {
    return signal((t, controls) => {
      let rands = getRandsAtTime(t.floor().add(0.5), n, controls.randSeed);
      if (!Array.isArray(rands))
        rands = [rands];
      const nums = rands.map((n, i) => [n, i]).sort((a, b) => (a[0] > b[0]) - (a[0] < b[0])).map((x) => x[1]);
      const i = _mod(t.cyclePos().mul(n).floor(), n);
      return nums[i];
    })._segment(n);
  };
  var _rearrangeWith = (ipat, n, pat) => {
    const pats = [...Array(n).keys()].map((i) => pat.zoom(fraction_default(i).div(n), fraction_default(i + 1).div(n)));
    return ipat.fmap((i) => pats[i].repeatCycles(n)._fast(n)).innerJoin();
  };
  var shuffle = register("shuffle", (n, pat) => {
    return _rearrangeWith(randrun(n), n, pat);
  });
  var scramble = register("scramble", (n, pat) => {
    return _rearrangeWith(_irand(n)._segment(n), n, pat);
  });
  var withSeed = (func, pat) => {
    return new Pattern((state) => {
      let { randSeed, ...controls } = state.controls;
      randSeed = func(randSeed);
      return pat.query(state.setControls({ ...controls, randSeed }));
    }, pat._steps);
  };
  var seed = register("seed", (n, pat) => {
    return withSeed(() => n, pat);
  });
  var rand = signal((t, controls) => getRandsAtTime(t, 1, controls.randSeed));
  var rand2 = rand.toBipolar();
  var _brandBy = (p) => rand.fmap((x) => x < p);
  var brandBy = (pPat) => reify(pPat).fmap(_brandBy).innerJoin();
  var brand = _brandBy(0.5);
  var _irand = (i) => rand.fmap((x) => Math.trunc(x * i));
  var irand = (ipat) => reify(ipat).fmap(_irand).innerJoin();
  var __chooseWith = (pat, xs) => {
    xs = xs.map(reify);
    if (xs.length == 0) {
      return silence;
    }
    return pat.range(0, xs.length).fmap((i) => {
      const key = Math.min(Math.max(Math.floor(i), 0), xs.length - 1);
      return xs[key];
    });
  };
  var chooseWith = (pat, xs) => {
    return __chooseWith(pat, xs).outerJoin();
  };
  var chooseInWith = (pat, xs) => {
    return __chooseWith(pat, xs).innerJoin();
  };
  var choose = (...xs) => chooseWith(rand, xs);
  var chooseIn = (...xs) => chooseInWith(rand, xs);
  Pattern.prototype.choose = function(...xs) {
    return chooseWith(this, xs);
  };
  Pattern.prototype.choose2 = function(...xs) {
    return chooseWith(this.fromBipolar(), xs);
  };
  var chooseCycles = (...xs) => chooseInWith(rand.segment(1), xs);
  var randcat = chooseCycles;
  var _wchooseWith = function(pat, ...pairs) {
    const values = pairs.map((pair) => reify(pair[0]));
    const weights = [];
    let total = pure(0);
    for (const pair of pairs) {
      total = total.add(pair[1]);
      weights.push(total);
    }
    const weightspat = sequenceP(weights);
    const match = function(r) {
      const findpat = total.mul(r);
      return weightspat.fmap((weights) => (find) => values[weights.findIndex((x) => x > find, weights)]).appLeft(findpat);
    };
    return pat.bind(match);
  };
  var wchooseWith = (...args) => _wchooseWith(...args).outerJoin();
  var wchoose = (...pairs) => wchooseWith(rand, ...pairs);
  var wchooseCycles = (...pairs) => _wchooseWith(rand.segment(1), ...pairs).innerJoin();
  var wrandcat = wchooseCycles;
  function _perlin(t, seed = 0) {
    let ta = Math.floor(t);
    let tb = ta + 1;
    const smootherStep = (x) => 6 * x ** 5 - 15 * x ** 4 + 10 * x ** 3;
    const interp = (x) => (a) => (b) => a + smootherStep(x) * (b - a);
    const ra = getRandsAtTime(ta, 1, seed);
    const rb = getRandsAtTime(tb, 1, seed);
    const v = interp(t - ta)(ra)(rb);
    return v;
  }
  function _berlin(t, seed = 0) {
    const prevRidgeStartIndex = Math.floor(t);
    const nextRidgeStartIndex = prevRidgeStartIndex + 1;
    const prevRidgeBottomPoint = getRandsAtTime(prevRidgeStartIndex, 1, seed);
    const height = getRandsAtTime(nextRidgeStartIndex, 1, seed);
    const nextRidgeTopPoint = prevRidgeBottomPoint + height;
    const currentPercent = (t - prevRidgeStartIndex) / (nextRidgeStartIndex - prevRidgeStartIndex);
    const interp = (a, b, t) => {
      return a + t * (b - a);
    };
    return interp(prevRidgeBottomPoint, nextRidgeTopPoint, currentPercent) / 2;
  }
  var perlin = signal((t, controls) => _perlin(t, controls.randSeed));
  var berlin = signal((t, controls) => _berlin(t, controls.randSeed));
  var degradeByWith = register("degradeByWith", (withPat, x, pat) => {
    if (!isPattern(withPat))
      withPat = pure(withPat);
    return pat.fmap((a) => (_) => a).appLeft(withPat.filterValues((v) => v > x));
  });
  var degradeBy = register("degradeBy", function(x, pat) {
    return pat._degradeByWith(rand, x);
  }, { preserveSteps: true });
  var degrade = register("degrade", (pat) => pat._degradeBy(0.5), { preserveSteps: true });
  var undegradeBy = register("undegradeBy", function(x, pat) {
    return pat._degradeByWith(rand.fmap((r) => 1 - r), x);
  }, { preserveSteps: true });
  var undegrade = register("undegrade", (pat) => pat._undegradeBy(0.5), { preserveSteps: true });
  var sometimesBy = register("sometimesBy", function(patx, func, pat) {
    func(pat);
    return reify(patx).fmap((x) => stack(pat._degradeBy(x), func(pat._undegradeBy(1 - x)))).innerJoin();
  });
  var sometimes = register("sometimes", function(func, pat) {
    return pat._sometimesBy(0.5, func);
  });
  var someCyclesBy = register("someCyclesBy", function(patx, func, pat) {
    return reify(patx).fmap((x) => stack(pat._degradeByWith(rand._segment(1), x), func(pat._degradeByWith(rand.fmap((r) => 1 - r)._segment(1), 1 - x)))).innerJoin();
  });
  var someCycles = register("someCycles", function(func, pat) {
    return pat._someCyclesBy(0.5, func);
  });
  var often = register("often", function(func, pat) {
    return pat.sometimesBy(0.75, func);
  });
  var rarely = register("rarely", function(func, pat) {
    return pat.sometimesBy(0.25, func);
  });
  var almostNever = register("almostNever", function(func, pat) {
    return pat.sometimesBy(0.1, func);
  });
  var almostAlways = register("almostAlways", function(func, pat) {
    return pat.sometimesBy(0.9, func);
  });
  var never = register("never", function(_, pat) {
    return pat;
  });
  var always = register("always", function(func, pat) {
    return func(pat);
  });
  function _keyDown(keyname) {
    if (Array.isArray(keyname) === false) {
      keyname = [keyname];
    }
    const keyState = getCurrentKeyboardState();
    if (keyState === undefined) {
      return false;
    }
    return keyname.every((x) => {
      const keyName = keyAlias.get(x) ?? x;
      return keyState[keyName];
    });
  }
  var whenKey = register("whenKey", function(input, func, pat) {
    return pat.when(_keyDown(input), func);
  });
  var keyDown = register("keyDown", function(pat) {
    return pat.fmap(_keyDown);
  });
  var cyclesPer = new Pattern(function(state) {
    return [new Hap(undefined, state.span, state.span.duration)];
  });
  var secondsPer = new Pattern(function(state) {
    return [new Hap(undefined, state.span, state.span.duration.div(state.controls?._cps ?? 0.5))];
  });
  var sper = secondsPer;
  var per = new Pattern(function(state) {
    return [new Hap(undefined, state.span, fraction_default(1).div(state.span.duration))];
  });
  var perCycle = per;
  var perx = new Pattern(function(state) {
    const n = fraction_default(1).div(state.span.duration);
    return [new Hap(undefined, state.span, Math.log(n) / Math.log(2) + 1)];
  });
  var open = signal((t) => t.min(1));
  var close = signal((t) => fraction_default(1).sub(t).max(0));
  var smooth = register("smooth", (pat) => {
    return new Pattern((state) => {
      const haps = pat.query(state);
      if (!haps.length) {
        return haps;
      }
      const lastHap = haps.reduce((max, hap) => hap.whole.end.gt(max.whole.end) ? hap : max);
      let onsetHaps = [
        ...haps,
        ...pat.query(state.withSpan((span) => new timespan_default(lastHap.whole.end, lastHap.whole.end)))
      ].sort((a, b) => a.whole.begin.compare(b.whole.begin)).filter((x, i, arr) => i === arr.length - 1 || x.whole.begin.ne(arr[i + 1].whole.begin));
      const newHaps = [];
      for (const hap of haps) {
        const next = onsetHaps.find((onsetHap) => onsetHap.whole.begin.eq(hap.whole.end));
        newHaps.push(__smoothHap(state.span.begin, hap, next));
      }
      return newHaps;
    });
  });
  function __smoothHap(time, hapA, hapB) {
    let a, b, context;
    if (Array.isArray(hapA.value)) {
      a = hapA.value[0];
      b = hapA.value[1];
      context = hapA.context;
    } else {
      a = hapA.value;
      if (hapB === undefined) {
        b = hapA.value;
        context = hapA.context;
      } else {
        b = Array.isArray(hapB.value) ? hapB.value[0] : hapB.value;
        context = hapA.combineContext(hapB);
      }
    }
    if (typeof a === "string") {
      a = noteToMidi(a);
    }
    if (typeof b === "string") {
      b = noteToMidi(b);
    }
    const progress = time.sub(hapA.whole.begin).div(hapA.whole.end.sub(hapA.whole.begin));
    return new Hap(hapA.whole, hapA.part, a + (b - a) * (progress.lt(0) ? 0 : progress), context);
  }
  var base = (n, b = 10, d = 0) => {
    if (Array.isArray(n)) {
      n = sequence(n);
    }
    n = reify(n);
    b = reify(b);
    d = reify(d);
    return d.withValue((e) => {
      return b.withValue((c) => {
        return n.withValue((v) => {
          let digits = [];
          let value = v;
          while (value > 0) {
            digits.unshift(value % c);
            value = Math.floor(value / c);
          }
          if (e) {
            const l = digits.length;
            if (l > e) {
              digits = digits.slice(-1 * e);
            }
          }
          return sequence(digits);
        }).squeezeJoin();
      }).squeezeJoin();
    }).squeezeJoin();
  };

  // vendor/strudel/pattern/stepwise.mjs
  function stepRegister(name, func, config = {}) {
    return register(name, func, { ...config, join: (x) => x.stepJoin() });
  }
  Pattern.prototype.stepJoin = function() {
    const pp = this;
    const first_t = stepcat(..._retime(_slices(pp.queryArc(0, 1))))._steps;
    const q = function(state) {
      const shifted = pp.early(state.span.begin.sam());
      const haps = shifted.query(state.setSpan(new timespan_default(fraction_default(0), fraction_default(1))));
      const pat = stepcat(..._retime(_slices(haps)));
      return pat.query(state);
    };
    return new Pattern(q, first_t);
  };
  Pattern.prototype.stepBind = function(func) {
    return this.fmap(func).stepJoin();
  };
  function _retime(timedHaps) {
    const occupied_perc = timedHaps.filter((t, pat) => pat.hasSteps).reduce((a, b) => a.add(b), fraction_default(0));
    const occupied_steps = removeUndefineds(timedHaps.map((t, pat) => pat._steps)).reduce((a, b) => a.add(b), fraction_default(0));
    const total_steps = occupied_perc.eq(0) ? undefined : occupied_steps.div(occupied_perc);
    function adjust(dur, pat) {
      if (pat._steps === undefined) {
        return [dur.mulmaybe(total_steps), pat];
      }
      return [pat._steps, pat];
    }
    return timedHaps.map((x) => adjust(...x));
  }
  function _slices(haps) {
    const breakpoints = haps.flatMap((hap) => [hap.part.begin, hap.part.end]);
    const unique = uniqsortr([fraction_default(0), fraction_default(1), ...breakpoints]);
    const slicespans = pairs(unique);
    return slicespans.map((s) => [
      s[1].sub(s[0]),
      stack(..._fitslice(new timespan_default(...s), haps).map((x) => x.value.withHap((h) => h.setContext(h.combineContext(x)))))
    ]);
  }
  function _fitslice(span, haps) {
    return removeUndefineds(haps.map((hap) => _match(span, hap)));
  }
  function _match(span, hap_p) {
    const subspan = span.intersection(hap_p.part);
    if (subspan == undefined) {
      return;
    }
    return new hap_default(hap_p.whole, subspan, hap_p.value, hap_p.context);
  }
  function _sequenceCount(x) {
    if (Array.isArray(x)) {
      if (x.length == 0) {
        return [silence, 0];
      }
      if (x.length == 1) {
        return _sequenceCount(x[0]);
      }
      return [fastcat(...x.map((a) => _sequenceCount(a)[0])), x.length];
    }
    return [reify(x), 1];
  }
  function _polymeterListSteps(steps, ...args) {
    const seqs = args.map((a) => _sequenceCount(a));
    if (seqs.length == 0) {
      return silence;
    }
    if (steps == 0) {
      steps = seqs[0][1];
    }
    const pats = [];
    for (const seq of seqs) {
      if (seq[1] == 0) {
        continue;
      }
      if (steps == seq[1]) {
        pats.push(seq[0]);
      } else {
        pats.push(seq[0]._fast(fraction_default(steps).div(fraction_default(seq[1]))));
      }
    }
    return stack(...pats);
  }
  var withStep = register("withStep", function(f, pat) {
    const cycles = time.segment(1).fmap(Math.floor);
    const steps = cycles._fast(pat._steps);
    return steps.fmap(function(step) {
      const newstep = f(step, pat._steps);
      return pat._late((step - newstep) / pat._steps);
    }).innerJoin();
  });
  function polymeter(...args) {
    if (Array.isArray(args[0])) {
      return _polymeterListSteps(0, ...args);
    }
    args = args.filter((arg) => arg.hasSteps);
    if (args.length == 0) {
      return silence;
    }
    const steps = lcm(...args.map((x) => x._steps));
    if (steps.eq(fraction_default(0))) {
      return nothing;
    }
    const result = stack(...args.map((x) => x.pace(steps)));
    result._steps = steps;
    return result;
  }
  var pm = polymeter;
  function stepcat(...timepats) {
    if (timepats.length === 0) {
      return nothing;
    }
    const findsteps = (x) => Array.isArray(x) ? x : [x._steps ?? 1, x];
    timepats = timepats.map(findsteps);
    if (timepats.find((x) => x[0] === undefined)) {
      const times = timepats.map((a) => a[0]).filter((x) => x !== undefined);
      if (times.length === 0) {
        return fastcat(...timepats.map((x) => x[1]));
      }
      if (times.length === timepats.length) {
        return nothing;
      }
      const avg = times.reduce((a, b) => a.add(b), fraction_default(0)).div(times.length);
      for (let timepat of timepats) {
        if (timepat[0] === undefined) {
          timepat[0] = avg;
        }
      }
    }
    if (timepats.length == 1) {
      const result = reify(timepats[0][1]);
      return result.withSteps((_) => timepats[0][0]);
    }
    const total = timepats.map((a) => a[0]).reduce((a, b) => a.add(b), fraction_default(0));
    let begin = fraction_default(0);
    const pats = [];
    for (const [time2, pat] of timepats) {
      if (fraction_default(time2).eq(0)) {
        continue;
      }
      const end = begin.add(time2);
      pats.push(reify(pat)._compress(begin.div(total), end.div(total)));
      begin = end;
    }
    const result = stack(...pats);
    result._steps = total;
    return result;
  }
  var timecat = stepcat;
  var timeCat = stepcat;
  function arrange(...sections) {
    const total = sections.reduce((sum, [cycles]) => sum + cycles, 0);
    sections = sections.map(([cycles, section]) => [cycles, section.fast(cycles)]);
    return stepcat(...sections).slow(total);
  }
  function _stackWith(func, pats) {
    pats = pats.map((pat) => Array.isArray(pat) ? sequence(...pat) : reify(pat));
    if (pats.length === 0) {
      return silence;
    }
    if (pats.length === 1) {
      return pats[0];
    }
    const [left, ...right] = pats.map((pat) => pat._steps);
    const steps = left.maximum(...right);
    return stack(...func(steps, pats));
  }
  function stackLeft(...pats) {
    return _stackWith((steps, pats) => pats.map((pat) => pat._steps.eq(steps) ? pat : stepcat(pat, gap(steps.sub(pat._steps)))), pats);
  }
  function stackRight(...pats) {
    return _stackWith((steps, pats) => pats.map((pat) => pat._steps.eq(steps) ? pat : stepcat(gap(steps.sub(pat._steps)), pat)), pats);
  }
  function stackCenter(...pats) {
    return _stackWith((steps, pats) => pats.map((pat) => {
      if (pat._steps.eq(steps)) {
        return pat;
      }
      const g = gap(steps.sub(pat._steps).div(2));
      return stepcat(g, pat, g);
    }), pats);
  }
  function stackCentre(...pats) {
    return stackCenter(...pats);
  }
  function stackRepeat(...pats) {
    return stackBy(reify("repeat"), ...pats);
  }
  function stackBy(by, ...pats) {
    const [left, ...right] = pats.map((pat) => pat._steps);
    const steps = left.maximum(...right);
    const lookup = {
      centre: stackCentre,
      left: stackLeft,
      right: stackRight,
      expand: stack,
      repeat: (...args) => polymeter(...args).pace(steps)
    };
    return by.inhabit(lookup).fmap((func) => func(...pats)).innerJoin().setSteps(steps);
  }
  var pace = register("pace", function(targetSteps, pat) {
    if (pat._steps === undefined) {
      return pat;
    }
    if (pat._steps.eq(fraction_default(0))) {
      return nothing;
    }
    return pat._fast(fraction_default(targetSteps).div(pat._steps)).setSteps(targetSteps);
  });
  function stepalt(...groups) {
    groups = groups.map((a) => Array.isArray(a) ? a.map(reify) : [reify(a)]);
    const cycles = lcm(...groups.map((x) => fraction_default(x.length)));
    let result = [];
    for (let cycle = 0;cycle < cycles; ++cycle) {
      result.push(...groups.map((x) => x.length == 0 ? silence : x[cycle % x.length]));
    }
    result = result.filter((x) => x.hasSteps && x._steps > 0);
    const steps = result.reduce((a, b) => a.add(b._steps), fraction_default(0));
    result = stepcat(...result);
    result._steps = steps;
    return result;
  }
  var stepearly = stepRegister("stepearly", function(t, pat) {
    if (!pat._steps) {
      return pat;
    }
    return pat._late(fraction_default(t).div(pat._steps));
  });
  var steplate = stepRegister("steplate", function(t, pat) {
    return pat._stepearly(fraction_default(0).sub(t));
  });
  var take = stepRegister("take", function(i, pat) {
    if (!pat.hasSteps) {
      return pat;
    }
    if (pat._steps.lte(0)) {
      return nothing;
    }
    i = fraction_default(i);
    if (i.eq(0)) {
      return nothing;
    }
    const flip = i < 0;
    if (flip) {
      i = i.abs();
    }
    const frac = i.div(pat._steps);
    if (frac.lte(0)) {
      return nothing;
    }
    if (frac.gte(1)) {
      return pat;
    }
    if (flip) {
      return pat.zoom(fraction_default(1).sub(frac), 1);
    }
    return pat.zoom(0, frac);
  });
  var drop = stepRegister("drop", function(i, pat) {
    if (!pat.hasSteps) {
      return pat;
    }
    i = fraction_default(i);
    if (i.lt(0)) {
      return pat.take(pat._steps.add(i));
    }
    return pat.take(fraction_default(0).sub(pat._steps.sub(i)));
  });
  var fairShare = stepRegister(["fairShare"], function(pat) {
    if (!pat.hasSteps) {
      return pat;
    }
    const n = pat._steps;
    if (n.lte(1)) {
      return pat;
    }
    const sumDigitsModN = (i) => {
      let sum = 0;
      let x = Math.floor(i);
      while (x > 0) {
        sum += x % n;
        x = Math.floor(x / n);
      }
      return sum % n;
    };
    return pat.withStep(sumDigitsModN);
  });
  var extend = stepRegister("extend", function(factor, pat) {
    return pat.fast(factor).expand(factor);
  });
  var replicate = stepRegister("replicate", function(factor, pat) {
    return pat.repeatCycles(factor).fast(factor).expand(factor);
  });
  var expand = stepRegister("expand", function(factor, pat) {
    return pat.withSteps((t) => t.mul(fraction_default(factor)));
  });
  var contract = stepRegister("contract", function(factor, pat) {
    return pat.withSteps((t) => t.div(fraction_default(factor)));
  });
  Pattern.prototype.shrinklist = function(amount) {
    const pat = this;
    if (!pat.hasSteps) {
      return [pat];
    }
    let [amountv, times] = Array.isArray(amount) ? amount : [amount, pat._steps];
    amountv = fraction_default(amountv);
    if (times === 0 || amountv === 0) {
      return [pat];
    }
    const fromstart = amountv > 0;
    const ranges = [];
    if (fromstart) {
      const seg = fraction_default(1).div(pat._steps).mul(amountv);
      for (let i = 0;i < times; ++i) {
        const s = seg.mul(i);
        if (s.gt(1)) {
          break;
        }
        ranges.push([s, 1]);
      }
    } else {
      amountv = fraction_default(0).sub(amountv);
      const seg = fraction_default(1).div(pat._steps).mul(amountv);
      for (let i = 0;i < times; ++i) {
        const e = fraction_default(1).sub(seg.mul(i));
        if (e.lt(0)) {
          break;
        }
        ranges.push([fraction_default(0), e]);
      }
    }
    return ranges.map((x) => pat.zoom(...x));
  };
  var shrinklist = (amount, pat) => pat.shrinklist(amount);
  Pattern.prototype.growlist = function(amount) {
    return this.shrinklist(amount).reverse();
  };
  var growlist = (amount, pat) => pat.growlist(amount);
  var shrink = stepRegister("shrink", function(amount, pat) {
    if (!pat.hasSteps) {
      return nothing;
    }
    const list = pat.shrinklist(amount);
    const result = stepcat(...list);
    result._steps = list.reduce((a, b) => a.add(b._steps), fraction_default(0));
    return result;
  });
  var grow = stepRegister("grow", function(amount, pat) {
    if (!pat.hasSteps) {
      return nothing;
    }
    const list = pat.shrinklist(fraction_default(0).sub(amount));
    list.reverse();
    const result = stepcat(...list);
    result._steps = list.reduce((a, b) => a.add(b._steps), fraction_default(0));
    return result;
  });
  var tour = function(pat, ...many) {
    return pat.tour(...many);
  };
  Pattern.prototype.tour = function(...many) {
    return stepcat(...[].concat(...many.map((x, i) => [...many.slice(0, many.length - i), this, ...many.slice(many.length - i)]), this, ...many));
  };
  var zip = function(...pats) {
    pats = pats.filter((pat) => pat.hasSteps);
    const zipped = slowcat(...pats.map((pat) => pat._slow(pat._steps)));
    const steps = lcm(...pats.map((x) => x._steps));
    return zipped._fast(steps).setSteps(steps);
  };
  var multiPatternFunctions2 = {
    stackLeft,
    stackRight,
    stackCenter,
    stackCentre,
    stackRepeat
  };
  for (const [name, func] of Object.entries(multiPatternFunctions2)) {
    Pattern.prototype[name] = function(...pats) {
      return func(this, ...pats);
    };
  }

  // vendor/strudel/pattern/euclid.mjs
  var left = function(n, x) {
    const [ons, offs] = n;
    const [xs, ys] = x;
    const [_xs, __xs] = splitAt(offs, xs);
    return [
      [offs, ons - offs],
      [zipWith((a, b) => a.concat(b), _xs, ys), __xs]
    ];
  };
  var right = function(n, x) {
    const [ons, offs] = n;
    const [xs, ys] = x;
    const [_ys, __ys] = splitAt(ons, ys);
    const result = [
      [ons, offs - ons],
      [zipWith((a, b) => a.concat(b), xs, _ys), __ys]
    ];
    return result;
  };
  var _bjorklund = function(n, x) {
    const [ons, offs] = n;
    return Math.min(ons, offs) <= 1 ? [n, x] : _bjorklund(...ons > offs ? left(n, x) : right(n, x));
  };
  var bjorklund = function(ons, steps, rotation = 0) {
    const invert = ons < 0;
    const absOns = Math.abs(ons);
    const offs = steps - absOns;
    const ones = Array(absOns).fill([1]);
    const zeros = Array(offs).fill([0]);
    const result = _bjorklund([absOns, offs], [ones, zeros]);
    const pattern = result[1][0].flat().concat(result[1][1].flat());
    const inverted = invert ? pattern.map((x) => 1 - x) : pattern;
    if (rotation) {
      return rotate(inverted, -rotation);
    }
    return inverted;
  };
  var _euclid = function(pulses, steps, rotation, pat) {
    if (steps === 0 || pulses === 0) {
      return silence;
    }
    const cycles = Math.ceil(Math.abs(pulses) / Math.abs(steps));
    const totalSteps = cycles * steps;
    if (totalSteps < 0) {
      return _euclidLegato(pulses, -totalSteps, rotation, pat.fast(cycles)).slow(cycles);
    }
    return pat.fast(cycles).struct(fastcat(...bjorklund(pulses, totalSteps, rotation))).slow(cycles);
  };
  var _euclidLegato = function(pulses, steps, rotation, pat) {
    let bin_pat = bjorklund(pulses, steps, 0);
    const firstOnset = bin_pat.indexOf(1);
    bin_pat = rotate(bin_pat, firstOnset);
    steps = Math.abs(steps);
    const gapless = bin_pat.join("").split("1").slice(1).map((s) => [s.length + 1, true]);
    return pat.struct(timeCat(...gapless).late(fraction_default(rotation + firstOnset).div(steps)));
  };
  var _joinedEuclid = makeJoinedPatternFunction(_euclid, (x) => x.innerJoin());
  var _euclidWithSteps = function(pulses, steps, rotation, pat, negateSteps = false) {
    const result = _joinedEuclid(pulses, negateSteps ? steps.mul(-1) : steps, rotation, pat);
    if (steps.__pure !== undefined) {
      result._steps = Math.abs(steps.__pure);
    }
    return result;
  };
  var euclid = register("euclid", (pulses, steps, pat) => _euclidWithSteps(pulses, steps, 0, pat), {
    patternify: false
  });
  var bjork = register("bjork", function(euc, pat) {
    if (!Array.isArray(euc)) {
      euc = [euc];
    }
    const [pulses, steps = pulses, rot = 0] = euc;
    return _euclid(pulses, steps, rot, pat);
  });
  var { euclidrot, euclidRot } = register(["euclidrot", "euclidRot"], (pulses, steps, rotation, pat) => _euclidWithSteps(pulses, steps, rotation, pat), { patternify: false });
  var euclidLegato = register(["euclidLegato"], (pulses, steps, pat) => _euclidWithSteps(pulses, steps, 0, pat, true), { patternify: false });
  var euclidLegatoRot = register(["euclidLegatoRot"], (pulses, steps, rotation, pat) => _euclidWithSteps(pulses, steps, rotation, pat, true), { patternify: false });
  var { euclidish, eish } = register(["euclidish", "eish"], function(pulses, steps, perc, pat) {
    const result = _euclidishJoined(pulses, steps, perc, pat);
    if (steps.__pure !== undefined) {
      result._steps = Math.abs(steps.__pure);
    }
    return result;
  }, { patternify: false });
  var _euclidishJoined = makeJoinedPatternFunction(function(pulses, steps, perc, pat) {
    const morphed = _morph(bjorklund(pulses, steps), new Array(pulses).fill(1), perc);
    return pat.struct(morphed).setSteps(steps);
  }, (x) => x.innerJoin());
  // vendor/strudel/pattern/impure.mjs
  var timelines = {};
  var reset_state = function() {
    reset_timelines();
  };
  var reset_timelines = function() {
    timelines = {};
  };
  var timeline = register("timeline", function(tpat, pat) {
    tpat = reify(tpat);
    const f = function(state) {
      const scheduler = !!state.controls.cyclist;
      const timehaps = tpat.query(state);
      const result = [];
      for (const timehap of timehaps) {
        const tlid = timehap.value;
        let offset;
        if (tlid === 0) {
          offset = 0;
        } else if (tlid in timelines) {
          offset = timelines[tlid];
        } else {
          const timearc = timehap.wholeOrPart();
          if (!scheduler || state.span.begin.lt(timearc.midpoint())) {
            offset = timearc.begin;
          } else {
            offset = timearc.end;
          }
        }
        if (scheduler) {
          timelines[tlid] = offset;
          if (tlid !== 0) {
            delete timelines[-tlid];
          }
        }
        const pathaps = pat.late(offset).query(state.setSpan(timehap.part)).map((h) => h.setContext(h.combineContext(timehap)));
        result.push(...pathaps);
      }
      return result;
    };
    return new Pattern(f, pat._steps);
  }, { patternify: false });
  // vendor/strudel/pattern/value.mjs
  function unionWithObj(a, b, func) {
    if (b?.value !== undefined && Object.keys(b).length === 1) {
      logger(`[warn]: Can't do arithmetic on control pattern.`);
      return a;
    }
    const common = Object.keys(a).filter((k) => Object.keys(b).includes(k));
    return { ...a, ...b, ...Object.fromEntries(common.map((k) => [k, func(a[k], b[k])])) };
  }
  var mul = curry((a, b) => a * b);
  var map = curry((f, anyFunctor) => anyFunctor.map(f));

  // vendor/strudel/pattern/operators.mjs
  var ALIGNMENTS = {
    in(self, other, func) {
      return self.fmap(func).appLeft(reify(other));
    },
    out(self, other, func) {
      return self.fmap(func).appRight(reify(other));
    },
    mix(self, other, func) {
      return self.fmap(func).appBoth(reify(other));
    },
    squeeze(self, other, func) {
      const otherPat = reify(other);
      return self.fmap((a) => otherPat.fmap((b) => func(a)(b))).squeezeJoin();
    },
    squeezeOut(self, other, func) {
      const otherPat = reify(other);
      return otherPat.fmap((a) => self.fmap((b) => func(b)(a))).squeezeJoin();
    },
    reset(self, other, func) {
      const otherPat = reify(other);
      return otherPat.fmap((b) => self.fmap((a) => func(a)(b))).resetJoin();
    },
    restart(self, other, func) {
      const otherPat = reify(other);
      return otherPat.fmap((b) => self.fmap((a) => func(a)(b))).restartJoin();
    },
    poly(self, other, func) {
      const otherPat = reify(other);
      return self.fmap((b) => otherPat.fmap((a) => func(a)(b))).polyJoin();
    }
  };
  ALIGNMENTS.squeezein = ALIGNMENTS.squeeze;
  var DEFAULT_ALIGNMENT = "in";
  var ALIGNMENT_KEYS = Object.keys(ALIGNMENTS).map((how) => how.toLowerCase());
  var setDefaultJoin = (alignment) => {
    alignment = alignment?.toLowerCase();
    if (DEFAULT_ALIGNMENT !== alignment && ALIGNMENT_KEYS.includes(alignment)) {
      DEFAULT_ALIGNMENT = alignment;
      setupAlignments();
    }
  };
  var checkArity = (name, args, expected) => {
    if (args.length !== expected) {
      throw new Error(`.${name}() expects ${expected} ${expected === 1 ? "input" : "inputs"} but got ${args.length}.`);
    }
  };
  var OPERATORS = {
    set: (a, b) => b,
    keep: (a) => a,
    keepif: (a, b) => b ? a : undefined,
    add: numeralArgs((a, b) => a + b),
    sub: numeralArgs((a, b) => a - b),
    mul: numeralArgs((a, b) => a * b),
    div: numeralArgs((a, b) => a / b),
    mod: numeralArgs(_mod),
    pow: numeralArgs(Math.pow),
    band: numeralArgs((a, b) => a & b),
    bor: numeralArgs((a, b) => a | b),
    bxor: numeralArgs((a, b) => a ^ b),
    blshift: numeralArgs((a, b) => a << b),
    brshift: numeralArgs((a, b) => a >> b),
    lt: (a, b) => a < b,
    gt: (a, b) => a > b,
    lte: (a, b) => a <= b,
    gte: (a, b) => a >= b,
    eq: (a, b) => a == b,
    eqt: (a, b) => a === b,
    ne: (a, b) => a != b,
    net: (a, b) => a !== b,
    and: (a, b) => a && b,
    or: (a, b) => a || b,
    func: (a, b) => b(a)
  };
  var setupAlignments = () => {
    for (const [operator, operatorFunc] of Object.entries(OPERATORS)) {
      Pattern.prototype["_" + operator] = function(value) {
        return this.fmap((x) => operatorFunc(x, value));
      };
      Object.defineProperty(Pattern.prototype, operator, {
        configurable: true,
        get: function() {
          const self = this;
          const wrapper = function(...args) {
            checkArity(operator, args, 1);
            return wrapper[DEFAULT_ALIGNMENT](args[0]);
          };
          for (const [alignment, alignmentFunc] of Object.entries(ALIGNMENTS)) {
            const alignmentName = alignment.toLowerCase();
            wrapper[alignmentName] = function(...args) {
              checkArity(`${operator}.${alignmentName}`, args, 1);
              const other = args[0];
              if (operator === "keepif") {
                return alignmentFunc(self, other, (a) => (b) => operatorFunc(a, b)).removeUndefineds();
              } else {
                return alignmentFunc(self, other, (a) => (b) => _composeOp(a, b, operatorFunc));
              }
            };
          }
          return wrapper;
        }
      });
    }
  };
  function _nonArrayObject(x) {
    return !Array.isArray(x) && typeof x === "object" && !isFraction(x);
  }
  function _composeOp(a, b, func) {
    if (_nonArrayObject(a) || _nonArrayObject(b)) {
      if (!_nonArrayObject(a)) {
        a = { value: a };
      }
      if (!_nonArrayObject(b)) {
        b = { value: b };
      }
      return unionWithObj(a, b, func);
    }
    return func(a, b);
  }
  setupAlignments();
  for (const alignment of ALIGNMENT_KEYS) {
    Pattern.prototype[alignment] = function(...args) {
      checkArity(alignment, args, 1);
      return this.set[alignment](args[0]);
    };
  }
  Pattern.prototype.struct = function(...args) {
    checkArity("struct", args, 1);
    return this.keepif.out(args[0]);
  };
  Pattern.prototype.structAll = function(...args) {
    checkArity("structAll", args, 1);
    return this.keep.out(args[0]);
  };
  Pattern.prototype.mask = function(...args) {
    checkArity("mask", args, 1);
    return this.keepif.in(args[0]);
  };
  Pattern.prototype.maskAll = function(...args) {
    checkArity("maskAll", args, 1);
    return this.keep.in(args[0]);
  };
  Pattern.prototype.reset = function(...args) {
    checkArity("reset", args, 1);
    return this.keepif.reset(args[0]);
  };
  Pattern.prototype.resetAll = function(...args) {
    checkArity("resetAll", args, 1);
    return this.keep.reset(args[0]);
  };
  Pattern.prototype.restart = function(...args) {
    checkArity("restart", args, 1);
    return this.keepif.restart(args[0]);
  };
  Pattern.prototype.restartAll = function(...args) {
    checkArity("restartAll", args, 1);
    return this.keep.restart(args[0]);
  };
  var mask = curry((a, b) => reify(b).mask(a));
  var struct = curry((a, b) => reify(b).struct(a));
  var superimpose = curry((a, b) => reify(b).superimpose(...a));
  var withValue = curry((a, b) => reify(b).withValue(a));
  var bind = curry((a, b) => reify(b).bind(a));
  var innerBind = curry((a, b) => reify(b).innerBind(a));
  var outerBind = curry((a, b) => reify(b).outerBind(a));
  var squeezeBind = curry((a, b) => reify(b).squeezeBind(a));
  var stepBind = curry((a, b) => reify(b).stepBind(a));
  var polyBind = curry((a, b) => reify(b).polyBind(a));
  var set = curry((a, b) => reify(b).set(a));
  var keep = curry((a, b) => reify(b).keep(a));
  var keepif = curry((a, b) => reify(b).keepif(a));
  var add = curry((a, b) => reify(b).add(a));
  var sub = curry((a, b) => reify(b).sub(a));
  var mul2 = curry((a, b) => reify(b).mul(a));
  var div = curry((a, b) => reify(b).div(a));
  var mod = curry((a, b) => reify(b).mod(a));
  var pow = curry((a, b) => reify(b).pow(a));
  var band = curry((a, b) => reify(b).band(a));
  var bor = curry((a, b) => reify(b).bor(a));
  var bxor = curry((a, b) => reify(b).bxor(a));
  var blshift = curry((a, b) => reify(b).blshift(a));
  var brshift = curry((a, b) => reify(b).brshift(a));
  var lt = curry((a, b) => reify(b).lt(a));
  var gt = curry((a, b) => reify(b).gt(a));
  var lte = curry((a, b) => reify(b).lte(a));
  var gte = curry((a, b) => reify(b).gte(a));
  var eq = curry((a, b) => reify(b).eq(a));
  var eqt = curry((a, b) => reify(b).eqt(a));
  var ne = curry((a, b) => reify(b).ne(a));
  var net = curry((a, b) => reify(b).net(a));
  var and = curry((a, b) => reify(b).and(a));
  var or = curry((a, b) => reify(b).or(a));
  var func = curry((a, b) => reify(b).func(a));
  // vendor/strudel/pattern/misc.mjs
  var ref = (accessor) => pure(1).withValue(() => reify(accessor())).innerJoin();
  var _ensureListPattern = (list) => {
    if (Array.isArray(list)) {
      return parray(list);
    }
    return reify(list);
  };
  Pattern.prototype.partials = function(list) {
    return this.withValue((v) => (l) => ({ ...v, partials: l })).appLeft(_ensureListPattern(list));
  };
  var partials = (list) => {
    return _ensureListPattern(list).as("partials");
  };
  Pattern.prototype.phases = function(list) {
    return this.withValue((v) => (l) => ({ ...v, phases: l })).appLeft(_ensureListPattern(list));
  };
  var phases = (list) => {
    return _ensureListPattern(list).as("phases");
  };
  Pattern.prototype.FX = function(...effects) {
    effects = effects.map(reify);
    return this.withValue((v) => (vEff) => {
      const currFX = v.FX ?? [];
      return { ...v, FX: currFX.concat(vEff) };
    }).appLeft(parray(effects));
  };
  var _asArrayPattern = (pats) => {
    const pack = (...xs) => xs;
    let acc = pure(curry(pack, pats.length));
    for (const p of pats)
      acc = acc.appLeft(p);
    return acc;
  };
  Pattern.prototype.worklet = function(src, ...inputs) {
    inputs = inputs.map(reify);
    return this.outerBind((v) => {
      return _asArrayPattern(inputs).withValue((vInput) => {
        const currInputs = v.workletInputs ?? [];
        return { ...v, workletSrc: src, workletInputs: currInputs.concat(vInput) };
      });
    });
  };
  var worklet = (...args) => pure({}).worklet(...args);
  // vendor/strudel/pattern/pick.mjs
  var _pick = function(lookup, pat, modulo = true) {
    const array = Array.isArray(lookup);
    const len = Object.keys(lookup).length;
    lookup = objectMap(lookup, reify);
    if (len === 0) {
      return silence;
    }
    return pat.fmap((i) => {
      let key = i;
      if (array) {
        key = modulo ? Math.round(key) % len : clamp(Math.round(key), 0, lookup.length - 1);
      }
      return lookup[key];
    });
  };
  var pick = function(lookup, pat) {
    if (Array.isArray(pat)) {
      [pat, lookup] = [lookup, pat];
    }
    return __pick(lookup, pat);
  };
  var __pick = register("pick", function(lookup, pat) {
    return _pick(lookup, pat, false).innerJoin();
  });
  var pickmod = register("pickmod", function(lookup, pat) {
    return _pick(lookup, pat, true).innerJoin();
  });
  var pickF = register("pickF", function(pickPattern, lookup, pat) {
    return pat.apply(pick(lookup, pickPattern));
  });
  var pickmodF = register("pickmodF", function(pickPattern, lookup, pat) {
    return pat.apply(pickmod(lookup, pickPattern));
  });
  var pickOut = register("pickOut", function(lookup, pat) {
    return _pick(lookup, pat, false).outerJoin();
  });
  var pickmodOut = register("pickmodOut", function(lookup, pat) {
    return _pick(lookup, pat, true).outerJoin();
  });
  var pickRestart = register("pickRestart", function(lookup, pat) {
    return _pick(lookup, pat, false).restartJoin();
  });
  var pickmodRestart = register("pickmodRestart", function(lookup, pat) {
    return _pick(lookup, pat, true).restartJoin();
  });
  var pickReset = register("pickReset", function(lookup, pat) {
    return _pick(lookup, pat, false).resetJoin();
  });
  var pickmodReset = register("pickmodReset", function(lookup, pat) {
    return _pick(lookup, pat, true).resetJoin();
  });
  var { inhabit, pickSqueeze } = register(["inhabit", "pickSqueeze"], function(lookup, pat) {
    return _pick(lookup, pat, false).squeezeJoin();
  });
  var { inhabitmod, pickmodSqueeze } = register(["inhabitmod", "pickmodSqueeze"], function(lookup, pat) {
    return _pick(lookup, pat, true).squeezeJoin();
  });
  var squeeze = (pat, xs) => {
    xs = xs.map(reify);
    if (xs.length == 0) {
      return silence;
    }
    return pat.fmap((i) => {
      const key = _mod(Math.round(i), xs.length);
      return xs[key];
    }).squeezeJoin();
  };
  // vendor/strudel/pattern/index.mjs
  logger("\uD83C\uDF00 @strudel/pattern loaded \uD83C\uDF00");
  if (globalThis._strudelLoaded) {
    console.warn(`@strudel/pattern was loaded more than once...
This might happen when you have multiple versions of strudel installed. 
Please check with "npm ls @strudel/pattern".`);
  }
  globalThis._strudelLoaded = true;

  // vendor/strudel/mini/krill-parser.js
  class peg$SyntaxError extends Error {
    constructor(message, expected, found, location) {
      super(message);
      this.expected = expected;
      this.found = found;
      this.location = location;
      this.name = "SyntaxError";
    }
  }
  function peg$padEnd(str, targetLength, padString) {
    padString = padString || " ";
    if (str.length > targetLength) {
      return str;
    }
    targetLength -= str.length;
    padString += padString.repeat(targetLength);
    return str + padString.slice(0, targetLength);
  }
  peg$SyntaxError.prototype.format = function(sources) {
    var str = "Error: " + this.message;
    if (this.location) {
      var src = null;
      var k;
      for (k = 0;k < sources.length; k++) {
        if (sources[k].source === this.location.source) {
          src = sources[k].text.split(/\r\n|\n|\r/g);
          break;
        }
      }
      var s = this.location.start;
      var offset_s = this.location.source && typeof this.location.source.offset === "function" ? this.location.source.offset(s) : s;
      var loc = this.location.source + ":" + offset_s.line + ":" + offset_s.column;
      if (src) {
        var e = this.location.end;
        var filler = peg$padEnd("", offset_s.line.toString().length, " ");
        var line = src[s.line - 1];
        var last = s.line === e.line ? e.column : line.length + 1;
        var hatLen = last - s.column || 1;
        str += `
 --> ` + loc + `
` + filler + ` |
` + offset_s.line + " | " + line + `
` + filler + " | " + peg$padEnd("", s.column - 1, " ") + peg$padEnd("", hatLen, "^");
      } else {
        str += `
 at ` + loc;
      }
    }
    return str;
  };
  peg$SyntaxError.buildMessage = function(expected, found) {
    var DESCRIBE_EXPECTATION_FNS = {
      literal: function(expectation) {
        return '"' + literalEscape(expectation.text) + '"';
      },
      class: function(expectation) {
        var escapedParts = expectation.parts.map(function(part) {
          return Array.isArray(part) ? classEscape(part[0]) + "-" + classEscape(part[1]) : classEscape(part);
        });
        return "[" + (expectation.inverted ? "^" : "") + escapedParts.join("") + "]";
      },
      any: function() {
        return "any character";
      },
      end: function() {
        return "end of input";
      },
      other: function(expectation) {
        return expectation.description;
      }
    };
    function hex(ch) {
      return ch.charCodeAt(0).toString(16).toUpperCase();
    }
    function literalEscape(s) {
      return s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\0/g, "\\0").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\x00-\x0F]/g, function(ch) {
        return "\\x0" + hex(ch);
      }).replace(/[\x10-\x1F\x7F-\x9F]/g, function(ch) {
        return "\\x" + hex(ch);
      });
    }
    function classEscape(s) {
      return s.replace(/\\/g, "\\\\").replace(/\]/g, "\\]").replace(/\^/g, "\\^").replace(/-/g, "\\-").replace(/\0/g, "\\0").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/[\x00-\x0F]/g, function(ch) {
        return "\\x0" + hex(ch);
      }).replace(/[\x10-\x1F\x7F-\x9F]/g, function(ch) {
        return "\\x" + hex(ch);
      });
    }
    function describeExpectation(expectation) {
      return DESCRIBE_EXPECTATION_FNS[expectation.type](expectation);
    }
    function describeExpected(expected) {
      var descriptions = expected.map(describeExpectation);
      var i, j;
      descriptions.sort();
      if (descriptions.length > 0) {
        for (i = 1, j = 1;i < descriptions.length; i++) {
          if (descriptions[i - 1] !== descriptions[i]) {
            descriptions[j] = descriptions[i];
            j++;
          }
        }
        descriptions.length = j;
      }
      switch (descriptions.length) {
        case 1:
          return descriptions[0];
        case 2:
          return descriptions[0] + " or " + descriptions[1];
        default:
          return descriptions.slice(0, -1).join(", ") + ", or " + descriptions[descriptions.length - 1];
      }
    }
    function describeFound(found) {
      return found ? '"' + literalEscape(found) + '"' : "end of input";
    }
    return "Expected " + describeExpected(expected) + " but " + describeFound(found) + " found.";
  };
  function peg$parse(input, options) {
    options = options !== undefined ? options : {};
    var peg$FAILED = {};
    var peg$source = options.grammarSource;
    var peg$startRuleFunctions = { start: peg$parsestart };
    var peg$startRuleFunction = peg$parsestart;
    var peg$c0 = ".";
    var peg$c1 = "-";
    var peg$c2 = "+";
    var peg$c3 = "0";
    var peg$c4 = ",";
    var peg$c5 = "|";
    var peg$c6 = "[";
    var peg$c7 = "]";
    var peg$c8 = "{";
    var peg$c9 = "}";
    var peg$c10 = "%";
    var peg$c11 = "<";
    var peg$c12 = ">";
    var peg$c13 = "!";
    var peg$c14 = "(";
    var peg$c15 = ")";
    var peg$c16 = "/";
    var peg$c17 = "*";
    var peg$c18 = "?";
    var peg$c19 = ":";
    var peg$c20 = "..";
    var peg$c21 = "^";
    var peg$c22 = "struct";
    var peg$c23 = "target";
    var peg$c24 = "euclid";
    var peg$c25 = "slow";
    var peg$c26 = "rotL";
    var peg$c27 = "rotR";
    var peg$c28 = "fast";
    var peg$c29 = "scale";
    var peg$c30 = "//";
    var peg$c31 = "cat";
    var peg$c32 = "$";
    var peg$c33 = "setcps";
    var peg$c34 = "setbpm";
    var peg$c35 = "hush";
    var peg$r0 = /^[1-9]/;
    var peg$r1 = /^[eE]/;
    var peg$r2 = /^[+\-]/;
    var peg$r3 = /^[0-9]/;
    var peg$r4 = /^[ \n\r\t\xA0]/;
    var peg$r5 = /^["']/;
    var peg$r6 = /^[#\--.0-9A-Z\^-_a-z~\xAA\xB5\xBA\xC0-\xD6\xD8-\xF6\xF8-\u02C1\u02C6-\u02D1\u02E0-\u02E4\u02EC\u02EE\u0370-\u0374\u0376-\u0377\u037A-\u037D\u037F\u0386\u0388-\u038A\u038C\u038E-\u03A1\u03A3-\u03F5\u03F7-\u0481\u048A-\u052F\u0531-\u0556\u0559\u0560-\u0588\u05D0-\u05EA\u05EF-\u05F2\u0620-\u064A\u066E-\u066F\u0671-\u06D3\u06D5\u06E5-\u06E6\u06EE-\u06EF\u06FA-\u06FC\u06FF\u0710\u0712-\u072F\u074D-\u07A5\u07B1\u07CA-\u07EA\u07F4-\u07F5\u07FA\u0800-\u0815\u081A\u0824\u0828\u0840-\u0858\u0860-\u086A\u08A0-\u08B4\u08B6-\u08BD\u0904-\u0939\u093D\u0950\u0958-\u0961\u0971-\u0980\u0985-\u098C\u098F-\u0990\u0993-\u09A8\u09AA-\u09B0\u09B2\u09B6-\u09B9\u09BD\u09CE\u09DC-\u09DD\u09DF-\u09E1\u09F0-\u09F1\u09FC\u0A05-\u0A0A\u0A0F-\u0A10\u0A13-\u0A28\u0A2A-\u0A30\u0A32-\u0A33\u0A35-\u0A36\u0A38-\u0A39\u0A59-\u0A5C\u0A5E\u0A72-\u0A74\u0A85-\u0A8D\u0A8F-\u0A91\u0A93-\u0AA8\u0AAA-\u0AB0\u0AB2-\u0AB3\u0AB5-\u0AB9\u0ABD\u0AD0\u0AE0-\u0AE1\u0AF9\u0B05-\u0B0C\u0B0F-\u0B10\u0B13-\u0B28\u0B2A-\u0B30\u0B32-\u0B33\u0B35-\u0B39\u0B3D\u0B5C-\u0B5D\u0B5F-\u0B61\u0B71\u0B83\u0B85-\u0B8A\u0B8E-\u0B90\u0B92-\u0B95\u0B99-\u0B9A\u0B9C\u0B9E-\u0B9F\u0BA3-\u0BA4\u0BA8-\u0BAA\u0BAE-\u0BB9\u0BD0\u0C05-\u0C0C\u0C0E-\u0C10\u0C12-\u0C28\u0C2A-\u0C39\u0C3D\u0C58-\u0C5A\u0C60-\u0C61\u0C80\u0C85-\u0C8C\u0C8E-\u0C90\u0C92-\u0CA8\u0CAA-\u0CB3\u0CB5-\u0CB9\u0CBD\u0CDE\u0CE0-\u0CE1\u0CF1-\u0CF2\u0D05-\u0D0C\u0D0E-\u0D10\u0D12-\u0D3A\u0D3D\u0D4E\u0D54-\u0D56\u0D5F-\u0D61\u0D7A-\u0D7F\u0D85-\u0D96\u0D9A-\u0DB1\u0DB3-\u0DBB\u0DBD\u0DC0-\u0DC6\u0E01-\u0E30\u0E32-\u0E33\u0E40-\u0E46\u0E81-\u0E82\u0E84\u0E87-\u0E88\u0E8A\u0E8D\u0E94-\u0E97\u0E99-\u0E9F\u0EA1-\u0EA3\u0EA5\u0EA7\u0EAA-\u0EAB\u0EAD-\u0EB0\u0EB2-\u0EB3\u0EBD\u0EC0-\u0EC4\u0EC6\u0EDC-\u0EDF\u0F00\u0F40-\u0F47\u0F49-\u0F6C\u0F88-\u0F8C\u1000-\u102A\u103F\u1050-\u1055\u105A-\u105D\u1061\u1065-\u1066\u106E-\u1070\u1075-\u1081\u108E\u10A0-\u10C5\u10C7\u10CD\u10D0-\u10FA\u10FC-\u1248\u124A-\u124D\u1250-\u1256\u1258\u125A-\u125D\u1260-\u1288\u128A-\u128D\u1290-\u12B0\u12B2-\u12B5\u12B8-\u12BE\u12C0\u12C2-\u12C5\u12C8-\u12D6\u12D8-\u1310\u1312-\u1315\u1318-\u135A\u1380-\u138F\u13A0-\u13F5\u13F8-\u13FD\u1401-\u166C\u166F-\u167F\u1681-\u169A\u16A0-\u16EA\u16EE-\u16F8\u1700-\u170C\u170E-\u1711\u1720-\u1731\u1740-\u1751\u1760-\u176C\u176E-\u1770\u1780-\u17B3\u17D7\u17DC\u1820-\u1878\u1880-\u1884\u1887-\u18A8\u18AA\u18B0-\u18F5\u1900-\u191E\u1950-\u196D\u1970-\u1974\u1980-\u19AB\u19B0-\u19C9\u1A00-\u1A16\u1A20-\u1A54\u1AA7\u1B05-\u1B33\u1B45-\u1B4B\u1B83-\u1BA0\u1BAE-\u1BAF\u1BBA-\u1BE5\u1C00-\u1C23\u1C4D-\u1C4F\u1C5A-\u1C7D\u1C80-\u1C88\u1C90-\u1CBA\u1CBD-\u1CBF\u1CE9-\u1CEC\u1CEE-\u1CF1\u1CF5-\u1CF6\u1D00-\u1DBF\u1E00-\u1F15\u1F18-\u1F1D\u1F20-\u1F45\u1F48-\u1F4D\u1F50-\u1F57\u1F59\u1F5B\u1F5D\u1F5F-\u1F7D\u1F80-\u1FB4\u1FB6-\u1FBC\u1FBE\u1FC2-\u1FC4\u1FC6-\u1FCC\u1FD0-\u1FD3\u1FD6-\u1FDB\u1FE0-\u1FEC\u1FF2-\u1FF4\u1FF6-\u1FFC\u2071\u207F\u2090-\u209C\u2102\u2107\u210A-\u2113\u2115\u2119-\u211D\u2124\u2126\u2128\u212A-\u212D\u212F-\u2139\u213C-\u213F\u2145-\u2149\u214E\u2160-\u2188\u2C00-\u2C2E\u2C30-\u2C5E\u2C60-\u2CE4\u2CEB-\u2CEE\u2CF2-\u2CF3\u2D00-\u2D25\u2D27\u2D2D\u2D30-\u2D67\u2D6F\u2D80-\u2D96\u2DA0-\u2DA6\u2DA8-\u2DAE\u2DB0-\u2DB6\u2DB8-\u2DBE\u2DC0-\u2DC6\u2DC8-\u2DCE\u2DD0-\u2DD6\u2DD8-\u2DDE\u2E2F\u3005-\u3007\u3021-\u3029\u3031-\u3035\u3038-\u303C\u3041-\u3096\u309D-\u309F\u30A1-\u30FA\u30FC-\u30FF\u3105-\u312F\u3131-\u318E\u31A0-\u31BA\u31F0-\u31FF\u3400-\u4DB5\u4E00-\u9FEF\uA000-\uA48C\uA4D0-\uA4FD\uA500-\uA60C\uA610-\uA61F\uA62A-\uA62B\uA640-\uA66E\uA67F-\uA69D\uA6A0-\uA6EF\uA717-\uA71F\uA722-\uA788\uA78B-\uA7B9\uA7F7-\uA801\uA803-\uA805\uA807-\uA80A\uA80C-\uA822\uA840-\uA873\uA882-\uA8B3\uA8F2-\uA8F7\uA8FB\uA8FD-\uA8FE\uA90A-\uA925\uA930-\uA946\uA960-\uA97C\uA984-\uA9B2\uA9CF\uA9E0-\uA9E4\uA9E6-\uA9EF\uA9FA-\uA9FE\uAA00-\uAA28\uAA40-\uAA42\uAA44-\uAA4B\uAA60-\uAA76\uAA7A\uAA7E-\uAAAF\uAAB1\uAAB5-\uAAB6\uAAB9-\uAABD\uAAC0\uAAC2\uAADB-\uAADD\uAAE0-\uAAEA\uAAF2-\uAAF4\uAB01-\uAB06\uAB09-\uAB0E\uAB11-\uAB16\uAB20-\uAB26\uAB28-\uAB2E\uAB30-\uAB5A\uAB5C-\uAB65\uAB70-\uABE2\uAC00-\uD7A3\uD7B0-\uD7C6\uD7CB-\uD7FB\uF900-\uFA6D\uFA70-\uFAD9\uFB00-\uFB06\uFB13-\uFB17\uFB1D\uFB1F-\uFB28\uFB2A-\uFB36\uFB38-\uFB3C\uFB3E\uFB40-\uFB41\uFB43-\uFB44\uFB46-\uFBB1\uFBD3-\uFD3D\uFD50-\uFD8F\uFD92-\uFDC7\uFDF0-\uFDFB\uFE70-\uFE74\uFE76-\uFEFC\uFF21-\uFF3A\uFF41-\uFF5A\uFF66-\uFFBE\uFFC2-\uFFC7\uFFCA-\uFFCF\uFFD2-\uFFD7\uFFDA-\uFFDC]/;
    var peg$r7 = /^[@_]/;
    var peg$r8 = /^[^\n]/;
    var peg$r9 = /^[A-Za-z\xAA\xB5\xBA\xC0-\xD6\xD8-\xF6\xF8-\u02C1\u02C6-\u02D1\u02E0-\u02E4\u02EC\u02EE\u0370-\u0374\u0376-\u0377\u037A-\u037D\u037F\u0386\u0388-\u038A\u038C\u038E-\u03A1\u03A3-\u03F5\u03F7-\u0481\u048A-\u052F\u0531-\u0556\u0559\u0560-\u0588\u05D0-\u05EA\u05EF-\u05F2\u0620-\u064A\u066E-\u066F\u0671-\u06D3\u06D5\u06E5-\u06E6\u06EE-\u06EF\u06FA-\u06FC\u06FF\u0710\u0712-\u072F\u074D-\u07A5\u07B1\u07CA-\u07EA\u07F4-\u07F5\u07FA\u0800-\u0815\u081A\u0824\u0828\u0840-\u0858\u0860-\u086A\u08A0-\u08B4\u08B6-\u08BD\u0904-\u0939\u093D\u0950\u0958-\u0961\u0971-\u0980\u0985-\u098C\u098F-\u0990\u0993-\u09A8\u09AA-\u09B0\u09B2\u09B6-\u09B9\u09BD\u09CE\u09DC-\u09DD\u09DF-\u09E1\u09F0-\u09F1\u09FC\u0A05-\u0A0A\u0A0F-\u0A10\u0A13-\u0A28\u0A2A-\u0A30\u0A32-\u0A33\u0A35-\u0A36\u0A38-\u0A39\u0A59-\u0A5C\u0A5E\u0A72-\u0A74\u0A85-\u0A8D\u0A8F-\u0A91\u0A93-\u0AA8\u0AAA-\u0AB0\u0AB2-\u0AB3\u0AB5-\u0AB9\u0ABD\u0AD0\u0AE0-\u0AE1\u0AF9\u0B05-\u0B0C\u0B0F-\u0B10\u0B13-\u0B28\u0B2A-\u0B30\u0B32-\u0B33\u0B35-\u0B39\u0B3D\u0B5C-\u0B5D\u0B5F-\u0B61\u0B71\u0B83\u0B85-\u0B8A\u0B8E-\u0B90\u0B92-\u0B95\u0B99-\u0B9A\u0B9C\u0B9E-\u0B9F\u0BA3-\u0BA4\u0BA8-\u0BAA\u0BAE-\u0BB9\u0BD0\u0C05-\u0C0C\u0C0E-\u0C10\u0C12-\u0C28\u0C2A-\u0C39\u0C3D\u0C58-\u0C5A\u0C60-\u0C61\u0C80\u0C85-\u0C8C\u0C8E-\u0C90\u0C92-\u0CA8\u0CAA-\u0CB3\u0CB5-\u0CB9\u0CBD\u0CDE\u0CE0-\u0CE1\u0CF1-\u0CF2\u0D05-\u0D0C\u0D0E-\u0D10\u0D12-\u0D3A\u0D3D\u0D4E\u0D54-\u0D56\u0D5F-\u0D61\u0D7A-\u0D7F\u0D85-\u0D96\u0D9A-\u0DB1\u0DB3-\u0DBB\u0DBD\u0DC0-\u0DC6\u0E01-\u0E30\u0E32-\u0E33\u0E40-\u0E46\u0E81-\u0E82\u0E84\u0E87-\u0E88\u0E8A\u0E8D\u0E94-\u0E97\u0E99-\u0E9F\u0EA1-\u0EA3\u0EA5\u0EA7\u0EAA-\u0EAB\u0EAD-\u0EB0\u0EB2-\u0EB3\u0EBD\u0EC0-\u0EC4\u0EC6\u0EDC-\u0EDF\u0F00\u0F40-\u0F47\u0F49-\u0F6C\u0F88-\u0F8C\u1000-\u102A\u103F\u1050-\u1055\u105A-\u105D\u1061\u1065-\u1066\u106E-\u1070\u1075-\u1081\u108E\u10A0-\u10C5\u10C7\u10CD\u10D0-\u10FA\u10FC-\u1248\u124A-\u124D\u1250-\u1256\u1258\u125A-\u125D\u1260-\u1288\u128A-\u128D\u1290-\u12B0\u12B2-\u12B5\u12B8-\u12BE\u12C0\u12C2-\u12C5\u12C8-\u12D6\u12D8-\u1310\u1312-\u1315\u1318-\u135A\u1380-\u138F\u13A0-\u13F5\u13F8-\u13FD\u1401-\u166C\u166F-\u167F\u1681-\u169A\u16A0-\u16EA\u16EE-\u16F8\u1700-\u170C\u170E-\u1711\u1720-\u1731\u1740-\u1751\u1760-\u176C\u176E-\u1770\u1780-\u17B3\u17D7\u17DC\u1820-\u1878\u1880-\u1884\u1887-\u18A8\u18AA\u18B0-\u18F5\u1900-\u191E\u1950-\u196D\u1970-\u1974\u1980-\u19AB\u19B0-\u19C9\u1A00-\u1A16\u1A20-\u1A54\u1AA7\u1B05-\u1B33\u1B45-\u1B4B\u1B83-\u1BA0\u1BAE-\u1BAF\u1BBA-\u1BE5\u1C00-\u1C23\u1C4D-\u1C4F\u1C5A-\u1C7D\u1C80-\u1C88\u1C90-\u1CBA\u1CBD-\u1CBF\u1CE9-\u1CEC\u1CEE-\u1CF1\u1CF5-\u1CF6\u1D00-\u1DBF\u1E00-\u1F15\u1F18-\u1F1D\u1F20-\u1F45\u1F48-\u1F4D\u1F50-\u1F57\u1F59\u1F5B\u1F5D\u1F5F-\u1F7D\u1F80-\u1FB4\u1FB6-\u1FBC\u1FBE\u1FC2-\u1FC4\u1FC6-\u1FCC\u1FD0-\u1FD3\u1FD6-\u1FDB\u1FE0-\u1FEC\u1FF2-\u1FF4\u1FF6-\u1FFC\u2071\u207F\u2090-\u209C\u2102\u2107\u210A-\u2113\u2115\u2119-\u211D\u2124\u2126\u2128\u212A-\u212D\u212F-\u2139\u213C-\u213F\u2145-\u2149\u214E\u2160-\u2188\u2C00-\u2C2E\u2C30-\u2C5E\u2C60-\u2CE4\u2CEB-\u2CEE\u2CF2-\u2CF3\u2D00-\u2D25\u2D27\u2D2D\u2D30-\u2D67\u2D6F\u2D80-\u2D96\u2DA0-\u2DA6\u2DA8-\u2DAE\u2DB0-\u2DB6\u2DB8-\u2DBE\u2DC0-\u2DC6\u2DC8-\u2DCE\u2DD0-\u2DD6\u2DD8-\u2DDE\u2E2F\u3005-\u3007\u3021-\u3029\u3031-\u3035\u3038-\u303C\u3041-\u3096\u309D-\u309F\u30A1-\u30FA\u30FC-\u30FF\u3105-\u312F\u3131-\u318E\u31A0-\u31BA\u31F0-\u31FF\u3400-\u4DB5\u4E00-\u9FEF\uA000-\uA48C\uA4D0-\uA4FD\uA500-\uA60C\uA610-\uA61F\uA62A-\uA62B\uA640-\uA66E\uA67F-\uA69D\uA6A0-\uA6EF\uA717-\uA71F\uA722-\uA788\uA78B-\uA7B9\uA7F7-\uA801\uA803-\uA805\uA807-\uA80A\uA80C-\uA822\uA840-\uA873\uA882-\uA8B3\uA8F2-\uA8F7\uA8FB\uA8FD-\uA8FE\uA90A-\uA925\uA930-\uA946\uA960-\uA97C\uA984-\uA9B2\uA9CF\uA9E0-\uA9E4\uA9E6-\uA9EF\uA9FA-\uA9FE\uAA00-\uAA28\uAA40-\uAA42\uAA44-\uAA4B\uAA60-\uAA76\uAA7A\uAA7E-\uAAAF\uAAB1\uAAB5-\uAAB6\uAAB9-\uAABD\uAAC0\uAAC2\uAADB-\uAADD\uAAE0-\uAAEA\uAAF2-\uAAF4\uAB01-\uAB06\uAB09-\uAB0E\uAB11-\uAB16\uAB20-\uAB26\uAB28-\uAB2E\uAB30-\uAB5A\uAB5C-\uAB65\uAB70-\uABE2\uAC00-\uD7A3\uD7B0-\uD7C6\uD7CB-\uD7FB\uF900-\uFA6D\uFA70-\uFAD9\uFB00-\uFB06\uFB13-\uFB17\uFB1D\uFB1F-\uFB28\uFB2A-\uFB36\uFB38-\uFB3C\uFB3E\uFB40-\uFB41\uFB43-\uFB44\uFB46-\uFBB1\uFBD3-\uFD3D\uFD50-\uFD8F\uFD92-\uFDC7\uFDF0-\uFDFB\uFE70-\uFE74\uFE76-\uFEFC\uFF21-\uFF3A\uFF41-\uFF5A\uFF66-\uFFBE\uFFC2-\uFFC7\uFFCA-\uFFCF\uFFD2-\uFFD7\uFFDA-\uFFDC]/;
    var peg$r10 = /^[a-z\xB5\xDF-\xF6\xF8-\xFF\u0101\u0103\u0105\u0107\u0109\u010B\u010D\u010F\u0111\u0113\u0115\u0117\u0119\u011B\u011D\u011F\u0121\u0123\u0125\u0127\u0129\u012B\u012D\u012F\u0131\u0133\u0135\u0137-\u0138\u013A\u013C\u013E\u0140\u0142\u0144\u0146\u0148-\u0149\u014B\u014D\u014F\u0151\u0153\u0155\u0157\u0159\u015B\u015D\u015F\u0161\u0163\u0165\u0167\u0169\u016B\u016D\u016F\u0171\u0173\u0175\u0177\u017A\u017C\u017E-\u0180\u0183\u0185\u0188\u018C-\u018D\u0192\u0195\u0199-\u019B\u019E\u01A1\u01A3\u01A5\u01A8\u01AA-\u01AB\u01AD\u01B0\u01B4\u01B6\u01B9-\u01BA\u01BD-\u01BF\u01C6\u01C9\u01CC\u01CE\u01D0\u01D2\u01D4\u01D6\u01D8\u01DA\u01DC-\u01DD\u01DF\u01E1\u01E3\u01E5\u01E7\u01E9\u01EB\u01ED\u01EF-\u01F0\u01F3\u01F5\u01F9\u01FB\u01FD\u01FF\u0201\u0203\u0205\u0207\u0209\u020B\u020D\u020F\u0211\u0213\u0215\u0217\u0219\u021B\u021D\u021F\u0221\u0223\u0225\u0227\u0229\u022B\u022D\u022F\u0231\u0233-\u0239\u023C\u023F-\u0240\u0242\u0247\u0249\u024B\u024D\u024F-\u0293\u0295-\u02AF\u0371\u0373\u0377\u037B-\u037D\u0390\u03AC-\u03CE\u03D0-\u03D1\u03D5-\u03D7\u03D9\u03DB\u03DD\u03DF\u03E1\u03E3\u03E5\u03E7\u03E9\u03EB\u03ED\u03EF-\u03F3\u03F5\u03F8\u03FB-\u03FC\u0430-\u045F\u0461\u0463\u0465\u0467\u0469\u046B\u046D\u046F\u0471\u0473\u0475\u0477\u0479\u047B\u047D\u047F\u0481\u048B\u048D\u048F\u0491\u0493\u0495\u0497\u0499\u049B\u049D\u049F\u04A1\u04A3\u04A5\u04A7\u04A9\u04AB\u04AD\u04AF\u04B1\u04B3\u04B5\u04B7\u04B9\u04BB\u04BD\u04BF\u04C2\u04C4\u04C6\u04C8\u04CA\u04CC\u04CE-\u04CF\u04D1\u04D3\u04D5\u04D7\u04D9\u04DB\u04DD\u04DF\u04E1\u04E3\u04E5\u04E7\u04E9\u04EB\u04ED\u04EF\u04F1\u04F3\u04F5\u04F7\u04F9\u04FB\u04FD\u04FF\u0501\u0503\u0505\u0507\u0509\u050B\u050D\u050F\u0511\u0513\u0515\u0517\u0519\u051B\u051D\u051F\u0521\u0523\u0525\u0527\u0529\u052B\u052D\u052F\u0560-\u0588\u10D0-\u10FA\u10FD-\u10FF\u13F8-\u13FD\u1C80-\u1C88\u1D00-\u1D2B\u1D6B-\u1D77\u1D79-\u1D9A\u1E01\u1E03\u1E05\u1E07\u1E09\u1E0B\u1E0D\u1E0F\u1E11\u1E13\u1E15\u1E17\u1E19\u1E1B\u1E1D\u1E1F\u1E21\u1E23\u1E25\u1E27\u1E29\u1E2B\u1E2D\u1E2F\u1E31\u1E33\u1E35\u1E37\u1E39\u1E3B\u1E3D\u1E3F\u1E41\u1E43\u1E45\u1E47\u1E49\u1E4B\u1E4D\u1E4F\u1E51\u1E53\u1E55\u1E57\u1E59\u1E5B\u1E5D\u1E5F\u1E61\u1E63\u1E65\u1E67\u1E69\u1E6B\u1E6D\u1E6F\u1E71\u1E73\u1E75\u1E77\u1E79\u1E7B\u1E7D\u1E7F\u1E81\u1E83\u1E85\u1E87\u1E89\u1E8B\u1E8D\u1E8F\u1E91\u1E93\u1E95-\u1E9D\u1E9F\u1EA1\u1EA3\u1EA5\u1EA7\u1EA9\u1EAB\u1EAD\u1EAF\u1EB1\u1EB3\u1EB5\u1EB7\u1EB9\u1EBB\u1EBD\u1EBF\u1EC1\u1EC3\u1EC5\u1EC7\u1EC9\u1ECB\u1ECD\u1ECF\u1ED1\u1ED3\u1ED5\u1ED7\u1ED9\u1EDB\u1EDD\u1EDF\u1EE1\u1EE3\u1EE5\u1EE7\u1EE9\u1EEB\u1EED\u1EEF\u1EF1\u1EF3\u1EF5\u1EF7\u1EF9\u1EFB\u1EFD\u1EFF-\u1F07\u1F10-\u1F15\u1F20-\u1F27\u1F30-\u1F37\u1F40-\u1F45\u1F50-\u1F57\u1F60-\u1F67\u1F70-\u1F7D\u1F80-\u1F87\u1F90-\u1F97\u1FA0-\u1FA7\u1FB0-\u1FB4\u1FB6-\u1FB7\u1FBE\u1FC2-\u1FC4\u1FC6-\u1FC7\u1FD0-\u1FD3\u1FD6-\u1FD7\u1FE0-\u1FE7\u1FF2-\u1FF4\u1FF6-\u1FF7\u210A\u210E-\u210F\u2113\u212F\u2134\u2139\u213C-\u213D\u2146-\u2149\u214E\u2184\u2C30-\u2C5E\u2C61\u2C65-\u2C66\u2C68\u2C6A\u2C6C\u2C71\u2C73-\u2C74\u2C76-\u2C7B\u2C81\u2C83\u2C85\u2C87\u2C89\u2C8B\u2C8D\u2C8F\u2C91\u2C93\u2C95\u2C97\u2C99\u2C9B\u2C9D\u2C9F\u2CA1\u2CA3\u2CA5\u2CA7\u2CA9\u2CAB\u2CAD\u2CAF\u2CB1\u2CB3\u2CB5\u2CB7\u2CB9\u2CBB\u2CBD\u2CBF\u2CC1\u2CC3\u2CC5\u2CC7\u2CC9\u2CCB\u2CCD\u2CCF\u2CD1\u2CD3\u2CD5\u2CD7\u2CD9\u2CDB\u2CDD\u2CDF\u2CE1\u2CE3-\u2CE4\u2CEC\u2CEE\u2CF3\u2D00-\u2D25\u2D27\u2D2D\uA641\uA643\uA645\uA647\uA649\uA64B\uA64D\uA64F\uA651\uA653\uA655\uA657\uA659\uA65B\uA65D\uA65F\uA661\uA663\uA665\uA667\uA669\uA66B\uA66D\uA681\uA683\uA685\uA687\uA689\uA68B\uA68D\uA68F\uA691\uA693\uA695\uA697\uA699\uA69B\uA723\uA725\uA727\uA729\uA72B\uA72D\uA72F-\uA731\uA733\uA735\uA737\uA739\uA73B\uA73D\uA73F\uA741\uA743\uA745\uA747\uA749\uA74B\uA74D\uA74F\uA751\uA753\uA755\uA757\uA759\uA75B\uA75D\uA75F\uA761\uA763\uA765\uA767\uA769\uA76B\uA76D\uA76F\uA771-\uA778\uA77A\uA77C\uA77F\uA781\uA783\uA785\uA787\uA78C\uA78E\uA791\uA793-\uA795\uA797\uA799\uA79B\uA79D\uA79F\uA7A1\uA7A3\uA7A5\uA7A7\uA7A9\uA7AF\uA7B5\uA7B7\uA7B9\uA7FA\uAB30-\uAB5A\uAB60-\uAB65\uAB70-\uABBF\uFB00-\uFB06\uFB13-\uFB17\uFF41-\uFF5A]/;
    var peg$r11 = /^[\u02B0-\u02C1\u02C6-\u02D1\u02E0-\u02E4\u02EC\u02EE\u0374\u037A\u0559\u0640\u06E5-\u06E6\u07F4-\u07F5\u07FA\u081A\u0824\u0828\u0971\u0E46\u0EC6\u10FC\u17D7\u1843\u1AA7\u1C78-\u1C7D\u1D2C-\u1D6A\u1D78\u1D9B-\u1DBF\u2071\u207F\u2090-\u209C\u2C7C-\u2C7D\u2D6F\u2E2F\u3005\u3031-\u3035\u303B\u309D-\u309E\u30FC-\u30FE\uA015\uA4F8-\uA4FD\uA60C\uA67F\uA69C-\uA69D\uA717-\uA71F\uA770\uA788\uA7F8-\uA7F9\uA9CF\uA9E6\uAA70\uAADD\uAAF3-\uAAF4\uAB5C-\uAB5F\uFF70\uFF9E-\uFF9F]/;
    var peg$r12 = /^[\xAA\xBA\u01BB\u01C0-\u01C3\u0294\u05D0-\u05EA\u05EF-\u05F2\u0620-\u063F\u0641-\u064A\u066E-\u066F\u0671-\u06D3\u06D5\u06EE-\u06EF\u06FA-\u06FC\u06FF\u0710\u0712-\u072F\u074D-\u07A5\u07B1\u07CA-\u07EA\u0800-\u0815\u0840-\u0858\u0860-\u086A\u08A0-\u08B4\u08B6-\u08BD\u0904-\u0939\u093D\u0950\u0958-\u0961\u0972-\u0980\u0985-\u098C\u098F-\u0990\u0993-\u09A8\u09AA-\u09B0\u09B2\u09B6-\u09B9\u09BD\u09CE\u09DC-\u09DD\u09DF-\u09E1\u09F0-\u09F1\u09FC\u0A05-\u0A0A\u0A0F-\u0A10\u0A13-\u0A28\u0A2A-\u0A30\u0A32-\u0A33\u0A35-\u0A36\u0A38-\u0A39\u0A59-\u0A5C\u0A5E\u0A72-\u0A74\u0A85-\u0A8D\u0A8F-\u0A91\u0A93-\u0AA8\u0AAA-\u0AB0\u0AB2-\u0AB3\u0AB5-\u0AB9\u0ABD\u0AD0\u0AE0-\u0AE1\u0AF9\u0B05-\u0B0C\u0B0F-\u0B10\u0B13-\u0B28\u0B2A-\u0B30\u0B32-\u0B33\u0B35-\u0B39\u0B3D\u0B5C-\u0B5D\u0B5F-\u0B61\u0B71\u0B83\u0B85-\u0B8A\u0B8E-\u0B90\u0B92-\u0B95\u0B99-\u0B9A\u0B9C\u0B9E-\u0B9F\u0BA3-\u0BA4\u0BA8-\u0BAA\u0BAE-\u0BB9\u0BD0\u0C05-\u0C0C\u0C0E-\u0C10\u0C12-\u0C28\u0C2A-\u0C39\u0C3D\u0C58-\u0C5A\u0C60-\u0C61\u0C80\u0C85-\u0C8C\u0C8E-\u0C90\u0C92-\u0CA8\u0CAA-\u0CB3\u0CB5-\u0CB9\u0CBD\u0CDE\u0CE0-\u0CE1\u0CF1-\u0CF2\u0D05-\u0D0C\u0D0E-\u0D10\u0D12-\u0D3A\u0D3D\u0D4E\u0D54-\u0D56\u0D5F-\u0D61\u0D7A-\u0D7F\u0D85-\u0D96\u0D9A-\u0DB1\u0DB3-\u0DBB\u0DBD\u0DC0-\u0DC6\u0E01-\u0E30\u0E32-\u0E33\u0E40-\u0E45\u0E81-\u0E82\u0E84\u0E87-\u0E88\u0E8A\u0E8D\u0E94-\u0E97\u0E99-\u0E9F\u0EA1-\u0EA3\u0EA5\u0EA7\u0EAA-\u0EAB\u0EAD-\u0EB0\u0EB2-\u0EB3\u0EBD\u0EC0-\u0EC4\u0EDC-\u0EDF\u0F00\u0F40-\u0F47\u0F49-\u0F6C\u0F88-\u0F8C\u1000-\u102A\u103F\u1050-\u1055\u105A-\u105D\u1061\u1065-\u1066\u106E-\u1070\u1075-\u1081\u108E\u1100-\u1248\u124A-\u124D\u1250-\u1256\u1258\u125A-\u125D\u1260-\u1288\u128A-\u128D\u1290-\u12B0\u12B2-\u12B5\u12B8-\u12BE\u12C0\u12C2-\u12C5\u12C8-\u12D6\u12D8-\u1310\u1312-\u1315\u1318-\u135A\u1380-\u138F\u1401-\u166C\u166F-\u167F\u1681-\u169A\u16A0-\u16EA\u16F1-\u16F8\u1700-\u170C\u170E-\u1711\u1720-\u1731\u1740-\u1751\u1760-\u176C\u176E-\u1770\u1780-\u17B3\u17DC\u1820-\u1842\u1844-\u1878\u1880-\u1884\u1887-\u18A8\u18AA\u18B0-\u18F5\u1900-\u191E\u1950-\u196D\u1970-\u1974\u1980-\u19AB\u19B0-\u19C9\u1A00-\u1A16\u1A20-\u1A54\u1B05-\u1B33\u1B45-\u1B4B\u1B83-\u1BA0\u1BAE-\u1BAF\u1BBA-\u1BE5\u1C00-\u1C23\u1C4D-\u1C4F\u1C5A-\u1C77\u1CE9-\u1CEC\u1CEE-\u1CF1\u1CF5-\u1CF6\u2135-\u2138\u2D30-\u2D67\u2D80-\u2D96\u2DA0-\u2DA6\u2DA8-\u2DAE\u2DB0-\u2DB6\u2DB8-\u2DBE\u2DC0-\u2DC6\u2DC8-\u2DCE\u2DD0-\u2DD6\u2DD8-\u2DDE\u3006\u303C\u3041-\u3096\u309F\u30A1-\u30FA\u30FF\u3105-\u312F\u3131-\u318E\u31A0-\u31BA\u31F0-\u31FF\u3400-\u4DB5\u4E00-\u9FEF\uA000-\uA014\uA016-\uA48C\uA4D0-\uA4F7\uA500-\uA60B\uA610-\uA61F\uA62A-\uA62B\uA66E\uA6A0-\uA6E5\uA78F\uA7F7\uA7FB-\uA801\uA803-\uA805\uA807-\uA80A\uA80C-\uA822\uA840-\uA873\uA882-\uA8B3\uA8F2-\uA8F7\uA8FB\uA8FD-\uA8FE\uA90A-\uA925\uA930-\uA946\uA960-\uA97C\uA984-\uA9B2\uA9E0-\uA9E4\uA9E7-\uA9EF\uA9FA-\uA9FE\uAA00-\uAA28\uAA40-\uAA42\uAA44-\uAA4B\uAA60-\uAA6F\uAA71-\uAA76\uAA7A\uAA7E-\uAAAF\uAAB1\uAAB5-\uAAB6\uAAB9-\uAABD\uAAC0\uAAC2\uAADB-\uAADC\uAAE0-\uAAEA\uAAF2\uAB01-\uAB06\uAB09-\uAB0E\uAB11-\uAB16\uAB20-\uAB26\uAB28-\uAB2E\uABC0-\uABE2\uAC00-\uD7A3\uD7B0-\uD7C6\uD7CB-\uD7FB\uF900-\uFA6D\uFA70-\uFAD9\uFB1D\uFB1F-\uFB28\uFB2A-\uFB36\uFB38-\uFB3C\uFB3E\uFB40-\uFB41\uFB43-\uFB44\uFB46-\uFBB1\uFBD3-\uFD3D\uFD50-\uFD8F\uFD92-\uFDC7\uFDF0-\uFDFB\uFE70-\uFE74\uFE76-\uFEFC\uFF66-\uFF6F\uFF71-\uFF9D\uFFA0-\uFFBE\uFFC2-\uFFC7\uFFCA-\uFFCF\uFFD2-\uFFD7\uFFDA-\uFFDC]/;
    var peg$r13 = /^[\u01C5\u01C8\u01CB\u01F2\u1F88-\u1F8F\u1F98-\u1F9F\u1FA8-\u1FAF\u1FBC\u1FCC\u1FFC]/;
    var peg$r14 = /^[A-Z\xC0-\xD6\xD8-\xDE\u0100\u0102\u0104\u0106\u0108\u010A\u010C\u010E\u0110\u0112\u0114\u0116\u0118\u011A\u011C\u011E\u0120\u0122\u0124\u0126\u0128\u012A\u012C\u012E\u0130\u0132\u0134\u0136\u0139\u013B\u013D\u013F\u0141\u0143\u0145\u0147\u014A\u014C\u014E\u0150\u0152\u0154\u0156\u0158\u015A\u015C\u015E\u0160\u0162\u0164\u0166\u0168\u016A\u016C\u016E\u0170\u0172\u0174\u0176\u0178-\u0179\u017B\u017D\u0181-\u0182\u0184\u0186-\u0187\u0189-\u018B\u018E-\u0191\u0193-\u0194\u0196-\u0198\u019C-\u019D\u019F-\u01A0\u01A2\u01A4\u01A6-\u01A7\u01A9\u01AC\u01AE-\u01AF\u01B1-\u01B3\u01B5\u01B7-\u01B8\u01BC\u01C4\u01C7\u01CA\u01CD\u01CF\u01D1\u01D3\u01D5\u01D7\u01D9\u01DB\u01DE\u01E0\u01E2\u01E4\u01E6\u01E8\u01EA\u01EC\u01EE\u01F1\u01F4\u01F6-\u01F8\u01FA\u01FC\u01FE\u0200\u0202\u0204\u0206\u0208\u020A\u020C\u020E\u0210\u0212\u0214\u0216\u0218\u021A\u021C\u021E\u0220\u0222\u0224\u0226\u0228\u022A\u022C\u022E\u0230\u0232\u023A-\u023B\u023D-\u023E\u0241\u0243-\u0246\u0248\u024A\u024C\u024E\u0370\u0372\u0376\u037F\u0386\u0388-\u038A\u038C\u038E-\u038F\u0391-\u03A1\u03A3-\u03AB\u03CF\u03D2-\u03D4\u03D8\u03DA\u03DC\u03DE\u03E0\u03E2\u03E4\u03E6\u03E8\u03EA\u03EC\u03EE\u03F4\u03F7\u03F9-\u03FA\u03FD-\u042F\u0460\u0462\u0464\u0466\u0468\u046A\u046C\u046E\u0470\u0472\u0474\u0476\u0478\u047A\u047C\u047E\u0480\u048A\u048C\u048E\u0490\u0492\u0494\u0496\u0498\u049A\u049C\u049E\u04A0\u04A2\u04A4\u04A6\u04A8\u04AA\u04AC\u04AE\u04B0\u04B2\u04B4\u04B6\u04B8\u04BA\u04BC\u04BE\u04C0-\u04C1\u04C3\u04C5\u04C7\u04C9\u04CB\u04CD\u04D0\u04D2\u04D4\u04D6\u04D8\u04DA\u04DC\u04DE\u04E0\u04E2\u04E4\u04E6\u04E8\u04EA\u04EC\u04EE\u04F0\u04F2\u04F4\u04F6\u04F8\u04FA\u04FC\u04FE\u0500\u0502\u0504\u0506\u0508\u050A\u050C\u050E\u0510\u0512\u0514\u0516\u0518\u051A\u051C\u051E\u0520\u0522\u0524\u0526\u0528\u052A\u052C\u052E\u0531-\u0556\u10A0-\u10C5\u10C7\u10CD\u13A0-\u13F5\u1C90-\u1CBA\u1CBD-\u1CBF\u1E00\u1E02\u1E04\u1E06\u1E08\u1E0A\u1E0C\u1E0E\u1E10\u1E12\u1E14\u1E16\u1E18\u1E1A\u1E1C\u1E1E\u1E20\u1E22\u1E24\u1E26\u1E28\u1E2A\u1E2C\u1E2E\u1E30\u1E32\u1E34\u1E36\u1E38\u1E3A\u1E3C\u1E3E\u1E40\u1E42\u1E44\u1E46\u1E48\u1E4A\u1E4C\u1E4E\u1E50\u1E52\u1E54\u1E56\u1E58\u1E5A\u1E5C\u1E5E\u1E60\u1E62\u1E64\u1E66\u1E68\u1E6A\u1E6C\u1E6E\u1E70\u1E72\u1E74\u1E76\u1E78\u1E7A\u1E7C\u1E7E\u1E80\u1E82\u1E84\u1E86\u1E88\u1E8A\u1E8C\u1E8E\u1E90\u1E92\u1E94\u1E9E\u1EA0\u1EA2\u1EA4\u1EA6\u1EA8\u1EAA\u1EAC\u1EAE\u1EB0\u1EB2\u1EB4\u1EB6\u1EB8\u1EBA\u1EBC\u1EBE\u1EC0\u1EC2\u1EC4\u1EC6\u1EC8\u1ECA\u1ECC\u1ECE\u1ED0\u1ED2\u1ED4\u1ED6\u1ED8\u1EDA\u1EDC\u1EDE\u1EE0\u1EE2\u1EE4\u1EE6\u1EE8\u1EEA\u1EEC\u1EEE\u1EF0\u1EF2\u1EF4\u1EF6\u1EF8\u1EFA\u1EFC\u1EFE\u1F08-\u1F0F\u1F18-\u1F1D\u1F28-\u1F2F\u1F38-\u1F3F\u1F48-\u1F4D\u1F59\u1F5B\u1F5D\u1F5F\u1F68-\u1F6F\u1FB8-\u1FBB\u1FC8-\u1FCB\u1FD8-\u1FDB\u1FE8-\u1FEC\u1FF8-\u1FFB\u2102\u2107\u210B-\u210D\u2110-\u2112\u2115\u2119-\u211D\u2124\u2126\u2128\u212A-\u212D\u2130-\u2133\u213E-\u213F\u2145\u2183\u2C00-\u2C2E\u2C60\u2C62-\u2C64\u2C67\u2C69\u2C6B\u2C6D-\u2C70\u2C72\u2C75\u2C7E-\u2C80\u2C82\u2C84\u2C86\u2C88\u2C8A\u2C8C\u2C8E\u2C90\u2C92\u2C94\u2C96\u2C98\u2C9A\u2C9C\u2C9E\u2CA0\u2CA2\u2CA4\u2CA6\u2CA8\u2CAA\u2CAC\u2CAE\u2CB0\u2CB2\u2CB4\u2CB6\u2CB8\u2CBA\u2CBC\u2CBE\u2CC0\u2CC2\u2CC4\u2CC6\u2CC8\u2CCA\u2CCC\u2CCE\u2CD0\u2CD2\u2CD4\u2CD6\u2CD8\u2CDA\u2CDC\u2CDE\u2CE0\u2CE2\u2CEB\u2CED\u2CF2\uA640\uA642\uA644\uA646\uA648\uA64A\uA64C\uA64E\uA650\uA652\uA654\uA656\uA658\uA65A\uA65C\uA65E\uA660\uA662\uA664\uA666\uA668\uA66A\uA66C\uA680\uA682\uA684\uA686\uA688\uA68A\uA68C\uA68E\uA690\uA692\uA694\uA696\uA698\uA69A\uA722\uA724\uA726\uA728\uA72A\uA72C\uA72E\uA732\uA734\uA736\uA738\uA73A\uA73C\uA73E\uA740\uA742\uA744\uA746\uA748\uA74A\uA74C\uA74E\uA750\uA752\uA754\uA756\uA758\uA75A\uA75C\uA75E\uA760\uA762\uA764\uA766\uA768\uA76A\uA76C\uA76E\uA779\uA77B\uA77D-\uA77E\uA780\uA782\uA784\uA786\uA78B\uA78D\uA790\uA792\uA796\uA798\uA79A\uA79C\uA79E\uA7A0\uA7A2\uA7A4\uA7A6\uA7A8\uA7AA-\uA7AE\uA7B0-\uA7B4\uA7B6\uA7B8\uFF21-\uFF3A]/;
    var peg$r15 = /^[\u16EE-\u16F0\u2160-\u2182\u2185-\u2188\u3007\u3021-\u3029\u3038-\u303A\uA6E6-\uA6EF]/;
    var peg$e0 = peg$otherExpectation("number");
    var peg$e1 = peg$literalExpectation(".", false);
    var peg$e2 = peg$classExpectation([["1", "9"]], false, false);
    var peg$e3 = peg$classExpectation(["e", "E"], false, false);
    var peg$e4 = peg$classExpectation(["+", "-"], false, false);
    var peg$e5 = peg$literalExpectation("-", false);
    var peg$e6 = peg$literalExpectation("+", false);
    var peg$e7 = peg$literalExpectation("0", false);
    var peg$e8 = peg$classExpectation([["0", "9"]], false, false);
    var peg$e9 = peg$otherExpectation("whitespace");
    var peg$e10 = peg$classExpectation([" ", `
`, "\r", "\t", " "], false, false);
    var peg$e11 = peg$literalExpectation(",", false);
    var peg$e12 = peg$literalExpectation("|", false);
    var peg$e13 = peg$classExpectation(['"', "'"], false, false);
    var peg$e14 = peg$otherExpectation('a letter, a number, "-", "#", ".", "^", "_"');
    var peg$e15 = peg$classExpectation(["#", ["-", "."], ["0", "9"], ["A", "Z"], ["^", "_"], ["a", "z"], "~", "ª", "µ", "º", ["À", "Ö"], ["Ø", "ö"], ["ø", "ˁ"], ["ˆ", "ˑ"], ["ˠ", "ˤ"], "ˬ", "ˮ", ["Ͱ", "ʹ"], ["Ͷ", "ͷ"], ["ͺ", "ͽ"], "Ϳ", "Ά", ["Έ", "Ί"], "Ό", ["Ύ", "Ρ"], ["Σ", "ϵ"], ["Ϸ", "ҁ"], ["Ҋ", "ԯ"], ["Ա", "Ֆ"], "ՙ", ["ՠ", "ֈ"], ["א", "ת"], ["ׯ", "ײ"], ["ؠ", "ي"], ["ٮ", "ٯ"], ["ٱ", "ۓ"], "ە", ["ۥ", "ۦ"], ["ۮ", "ۯ"], ["ۺ", "ۼ"], "ۿ", "ܐ", ["ܒ", "ܯ"], ["ݍ", "ޥ"], "ޱ", ["ߊ", "ߪ"], ["ߴ", "ߵ"], "ߺ", ["ࠀ", "ࠕ"], "ࠚ", "ࠤ", "ࠨ", ["ࡀ", "ࡘ"], ["ࡠ", "ࡪ"], ["ࢠ", "ࢴ"], ["ࢶ", "ࢽ"], ["ऄ", "ह"], "ऽ", "ॐ", ["क़", "ॡ"], ["ॱ", "ঀ"], ["অ", "ঌ"], ["এ", "ঐ"], ["ও", "ন"], ["প", "র"], "ল", ["শ", "হ"], "ঽ", "ৎ", ["ড়", "ঢ়"], ["য়", "ৡ"], ["ৰ", "ৱ"], "ৼ", ["ਅ", "ਊ"], ["ਏ", "ਐ"], ["ਓ", "ਨ"], ["ਪ", "ਰ"], ["ਲ", "ਲ਼"], ["ਵ", "ਸ਼"], ["ਸ", "ਹ"], ["ਖ਼", "ੜ"], "ਫ਼", ["ੲ", "ੴ"], ["અ", "ઍ"], ["એ", "ઑ"], ["ઓ", "ન"], ["પ", "ર"], ["લ", "ળ"], ["વ", "હ"], "ઽ", "ૐ", ["ૠ", "ૡ"], "ૹ", ["ଅ", "ଌ"], ["ଏ", "ଐ"], ["ଓ", "ନ"], ["ପ", "ର"], ["ଲ", "ଳ"], ["ଵ", "ହ"], "ଽ", ["ଡ଼", "ଢ଼"], ["ୟ", "ୡ"], "ୱ", "ஃ", ["அ", "ஊ"], ["எ", "ஐ"], ["ஒ", "க"], ["ங", "ச"], "ஜ", ["ஞ", "ட"], ["ண", "த"], ["ந", "ப"], ["ம", "ஹ"], "ௐ", ["అ", "ఌ"], ["ఎ", "ఐ"], ["ఒ", "న"], ["ప", "హ"], "ఽ", ["ౘ", "ౚ"], ["ౠ", "ౡ"], "ಀ", ["ಅ", "ಌ"], ["ಎ", "ಐ"], ["ಒ", "ನ"], ["ಪ", "ಳ"], ["ವ", "ಹ"], "ಽ", "ೞ", ["ೠ", "ೡ"], ["ೱ", "ೲ"], ["അ", "ഌ"], ["എ", "ഐ"], ["ഒ", "ഺ"], "ഽ", "ൎ", ["ൔ", "ൖ"], ["ൟ", "ൡ"], ["ൺ", "ൿ"], ["අ", "ඖ"], ["ක", "න"], ["ඳ", "ර"], "ල", ["ව", "ෆ"], ["ก", "ะ"], ["า", "ำ"], ["เ", "ๆ"], ["ກ", "ຂ"], "ຄ", ["ງ", "ຈ"], "ຊ", "ຍ", ["ດ", "ທ"], ["ນ", "ຟ"], ["ມ", "ຣ"], "ລ", "ວ", ["ສ", "ຫ"], ["ອ", "ະ"], ["າ", "ຳ"], "ຽ", ["ເ", "ໄ"], "ໆ", ["ໜ", "ໟ"], "ༀ", ["ཀ", "ཇ"], ["ཉ", "ཬ"], ["ྈ", "ྌ"], ["က", "ဪ"], "ဿ", ["ၐ", "ၕ"], ["ၚ", "ၝ"], "ၡ", ["ၥ", "ၦ"], ["ၮ", "ၰ"], ["ၵ", "ႁ"], "ႎ", ["Ⴀ", "Ⴥ"], "Ⴧ", "Ⴭ", ["ა", "ჺ"], ["ჼ", "ቈ"], ["ቊ", "ቍ"], ["ቐ", "ቖ"], "ቘ", ["ቚ", "ቝ"], ["በ", "ኈ"], ["ኊ", "ኍ"], ["ነ", "ኰ"], ["ኲ", "ኵ"], ["ኸ", "ኾ"], "ዀ", ["ዂ", "ዅ"], ["ወ", "ዖ"], ["ዘ", "ጐ"], ["ጒ", "ጕ"], ["ጘ", "ፚ"], ["ᎀ", "ᎏ"], ["Ꭰ", "Ᏽ"], ["ᏸ", "ᏽ"], ["ᐁ", "ᙬ"], ["ᙯ", "ᙿ"], ["ᚁ", "ᚚ"], ["ᚠ", "ᛪ"], ["ᛮ", "ᛸ"], ["ᜀ", "ᜌ"], ["ᜎ", "ᜑ"], ["ᜠ", "ᜱ"], ["ᝀ", "ᝑ"], ["ᝠ", "ᝬ"], ["ᝮ", "ᝰ"], ["ក", "ឳ"], "ៗ", "ៜ", ["ᠠ", "ᡸ"], ["ᢀ", "ᢄ"], ["ᢇ", "ᢨ"], "ᢪ", ["ᢰ", "ᣵ"], ["ᤀ", "ᤞ"], ["ᥐ", "ᥭ"], ["ᥰ", "ᥴ"], ["ᦀ", "ᦫ"], ["ᦰ", "ᧉ"], ["ᨀ", "ᨖ"], ["ᨠ", "ᩔ"], "ᪧ", ["ᬅ", "ᬳ"], ["ᭅ", "ᭋ"], ["ᮃ", "ᮠ"], ["ᮮ", "ᮯ"], ["ᮺ", "ᯥ"], ["ᰀ", "ᰣ"], ["ᱍ", "ᱏ"], ["ᱚ", "ᱽ"], ["ᲀ", "ᲈ"], ["Ა", "Ჺ"], ["Ჽ", "Ჿ"], ["ᳩ", "ᳬ"], ["ᳮ", "ᳱ"], ["ᳵ", "ᳶ"], ["ᴀ", "ᶿ"], ["Ḁ", "ἕ"], ["Ἐ", "Ἕ"], ["ἠ", "ὅ"], ["Ὀ", "Ὅ"], ["ὐ", "ὗ"], "Ὑ", "Ὓ", "Ὕ", ["Ὗ", "ώ"], ["ᾀ", "ᾴ"], ["ᾶ", "ᾼ"], "ι", ["ῂ", "ῄ"], ["ῆ", "ῌ"], ["ῐ", "ΐ"], ["ῖ", "Ί"], ["ῠ", "Ῥ"], ["ῲ", "ῴ"], ["ῶ", "ῼ"], "ⁱ", "ⁿ", ["ₐ", "ₜ"], "ℂ", "ℇ", ["ℊ", "ℓ"], "ℕ", ["ℙ", "ℝ"], "ℤ", "Ω", "ℨ", ["K", "ℭ"], ["ℯ", "ℹ"], ["ℼ", "ℿ"], ["ⅅ", "ⅉ"], "ⅎ", ["Ⅰ", "ↈ"], ["Ⰰ", "Ⱞ"], ["ⰰ", "ⱞ"], ["Ⱡ", "ⳤ"], ["Ⳬ", "ⳮ"], ["Ⳳ", "ⳳ"], ["ⴀ", "ⴥ"], "ⴧ", "ⴭ", ["ⴰ", "ⵧ"], "ⵯ", ["ⶀ", "ⶖ"], ["ⶠ", "ⶦ"], ["ⶨ", "ⶮ"], ["ⶰ", "ⶶ"], ["ⶸ", "ⶾ"], ["ⷀ", "ⷆ"], ["ⷈ", "ⷎ"], ["ⷐ", "ⷖ"], ["ⷘ", "ⷞ"], "ⸯ", ["々", "〇"], ["〡", "〩"], ["〱", "〵"], ["〸", "〼"], ["ぁ", "ゖ"], ["ゝ", "ゟ"], ["ァ", "ヺ"], ["ー", "ヿ"], ["ㄅ", "ㄯ"], ["ㄱ", "ㆎ"], ["ㆠ", "ㆺ"], ["ㇰ", "ㇿ"], ["㐀", "䶵"], ["一", "鿯"], ["ꀀ", "ꒌ"], ["ꓐ", "ꓽ"], ["ꔀ", "ꘌ"], ["ꘐ", "ꘟ"], ["ꘪ", "ꘫ"], ["Ꙁ", "ꙮ"], ["ꙿ", "ꚝ"], ["ꚠ", "ꛯ"], ["ꜗ", "ꜟ"], ["Ꜣ", "ꞈ"], ["Ꞌ", "ꞹ"], ["ꟷ", "ꠁ"], ["ꠃ", "ꠅ"], ["ꠇ", "ꠊ"], ["ꠌ", "ꠢ"], ["ꡀ", "ꡳ"], ["ꢂ", "ꢳ"], ["ꣲ", "ꣷ"], "ꣻ", ["ꣽ", "ꣾ"], ["ꤊ", "ꤥ"], ["ꤰ", "ꥆ"], ["ꥠ", "ꥼ"], ["ꦄ", "ꦲ"], "ꧏ", ["ꧠ", "ꧤ"], ["ꧦ", "ꧯ"], ["ꧺ", "ꧾ"], ["ꨀ", "ꨨ"], ["ꩀ", "ꩂ"], ["ꩄ", "ꩋ"], ["ꩠ", "ꩶ"], "ꩺ", ["ꩾ", "ꪯ"], "ꪱ", ["ꪵ", "ꪶ"], ["ꪹ", "ꪽ"], "ꫀ", "ꫂ", ["ꫛ", "ꫝ"], ["ꫠ", "ꫪ"], ["ꫲ", "ꫴ"], ["ꬁ", "ꬆ"], ["ꬉ", "ꬎ"], ["ꬑ", "ꬖ"], ["ꬠ", "ꬦ"], ["ꬨ", "ꬮ"], ["ꬰ", "ꭚ"], ["ꭜ", "ꭥ"], ["ꭰ", "ꯢ"], ["가", "힣"], ["ힰ", "ퟆ"], ["ퟋ", "ퟻ"], ["豈", "舘"], ["並", "龎"], ["ﬀ", "ﬆ"], ["ﬓ", "ﬗ"], "יִ", ["ײַ", "ﬨ"], ["שׁ", "זּ"], ["טּ", "לּ"], "מּ", ["נּ", "סּ"], ["ףּ", "פּ"], ["צּ", "ﮱ"], ["ﯓ", "ﴽ"], ["ﵐ", "ﶏ"], ["ﶒ", "ﷇ"], ["ﷰ", "ﷻ"], ["ﹰ", "ﹴ"], ["ﹶ", "ﻼ"], ["Ａ", "Ｚ"], ["ａ", "ｚ"], ["ｦ", "ﾾ"], ["ￂ", "ￇ"], ["ￊ", "ￏ"], ["ￒ", "ￗ"], ["ￚ", "ￜ"]], false, false);
    var peg$e16 = peg$literalExpectation("[", false);
    var peg$e17 = peg$literalExpectation("]", false);
    var peg$e18 = peg$literalExpectation("{", false);
    var peg$e19 = peg$literalExpectation("}", false);
    var peg$e20 = peg$literalExpectation("%", false);
    var peg$e21 = peg$literalExpectation("<", false);
    var peg$e22 = peg$literalExpectation(">", false);
    var peg$e23 = peg$classExpectation(["@", "_"], false, false);
    var peg$e24 = peg$literalExpectation("!", false);
    var peg$e25 = peg$literalExpectation("(", false);
    var peg$e26 = peg$literalExpectation(")", false);
    var peg$e27 = peg$literalExpectation("/", false);
    var peg$e28 = peg$literalExpectation("*", false);
    var peg$e29 = peg$literalExpectation("?", false);
    var peg$e30 = peg$literalExpectation(":", false);
    var peg$e31 = peg$literalExpectation("..", false);
    var peg$e32 = peg$literalExpectation("^", false);
    var peg$e33 = peg$literalExpectation("struct", false);
    var peg$e34 = peg$literalExpectation("target", false);
    var peg$e35 = peg$literalExpectation("euclid", false);
    var peg$e36 = peg$literalExpectation("slow", false);
    var peg$e37 = peg$literalExpectation("rotL", false);
    var peg$e38 = peg$literalExpectation("rotR", false);
    var peg$e39 = peg$literalExpectation("fast", false);
    var peg$e40 = peg$literalExpectation("scale", false);
    var peg$e41 = peg$literalExpectation("//", false);
    var peg$e42 = peg$classExpectation([`
`], true, false);
    var peg$e43 = peg$literalExpectation("cat", false);
    var peg$e44 = peg$literalExpectation("$", false);
    var peg$e45 = peg$literalExpectation("setcps", false);
    var peg$e46 = peg$literalExpectation("setbpm", false);
    var peg$e47 = peg$literalExpectation("hush", false);
    var peg$e48 = peg$classExpectation([["A", "Z"], ["a", "z"], "ª", "µ", "º", ["À", "Ö"], ["Ø", "ö"], ["ø", "ˁ"], ["ˆ", "ˑ"], ["ˠ", "ˤ"], "ˬ", "ˮ", ["Ͱ", "ʹ"], ["Ͷ", "ͷ"], ["ͺ", "ͽ"], "Ϳ", "Ά", ["Έ", "Ί"], "Ό", ["Ύ", "Ρ"], ["Σ", "ϵ"], ["Ϸ", "ҁ"], ["Ҋ", "ԯ"], ["Ա", "Ֆ"], "ՙ", ["ՠ", "ֈ"], ["א", "ת"], ["ׯ", "ײ"], ["ؠ", "ي"], ["ٮ", "ٯ"], ["ٱ", "ۓ"], "ە", ["ۥ", "ۦ"], ["ۮ", "ۯ"], ["ۺ", "ۼ"], "ۿ", "ܐ", ["ܒ", "ܯ"], ["ݍ", "ޥ"], "ޱ", ["ߊ", "ߪ"], ["ߴ", "ߵ"], "ߺ", ["ࠀ", "ࠕ"], "ࠚ", "ࠤ", "ࠨ", ["ࡀ", "ࡘ"], ["ࡠ", "ࡪ"], ["ࢠ", "ࢴ"], ["ࢶ", "ࢽ"], ["ऄ", "ह"], "ऽ", "ॐ", ["क़", "ॡ"], ["ॱ", "ঀ"], ["অ", "ঌ"], ["এ", "ঐ"], ["ও", "ন"], ["প", "র"], "ল", ["শ", "হ"], "ঽ", "ৎ", ["ড়", "ঢ়"], ["য়", "ৡ"], ["ৰ", "ৱ"], "ৼ", ["ਅ", "ਊ"], ["ਏ", "ਐ"], ["ਓ", "ਨ"], ["ਪ", "ਰ"], ["ਲ", "ਲ਼"], ["ਵ", "ਸ਼"], ["ਸ", "ਹ"], ["ਖ਼", "ੜ"], "ਫ਼", ["ੲ", "ੴ"], ["અ", "ઍ"], ["એ", "ઑ"], ["ઓ", "ન"], ["પ", "ર"], ["લ", "ળ"], ["વ", "હ"], "ઽ", "ૐ", ["ૠ", "ૡ"], "ૹ", ["ଅ", "ଌ"], ["ଏ", "ଐ"], ["ଓ", "ନ"], ["ପ", "ର"], ["ଲ", "ଳ"], ["ଵ", "ହ"], "ଽ", ["ଡ଼", "ଢ଼"], ["ୟ", "ୡ"], "ୱ", "ஃ", ["அ", "ஊ"], ["எ", "ஐ"], ["ஒ", "க"], ["ங", "ச"], "ஜ", ["ஞ", "ட"], ["ண", "த"], ["ந", "ப"], ["ம", "ஹ"], "ௐ", ["అ", "ఌ"], ["ఎ", "ఐ"], ["ఒ", "న"], ["ప", "హ"], "ఽ", ["ౘ", "ౚ"], ["ౠ", "ౡ"], "ಀ", ["ಅ", "ಌ"], ["ಎ", "ಐ"], ["ಒ", "ನ"], ["ಪ", "ಳ"], ["ವ", "ಹ"], "ಽ", "ೞ", ["ೠ", "ೡ"], ["ೱ", "ೲ"], ["അ", "ഌ"], ["എ", "ഐ"], ["ഒ", "ഺ"], "ഽ", "ൎ", ["ൔ", "ൖ"], ["ൟ", "ൡ"], ["ൺ", "ൿ"], ["අ", "ඖ"], ["ක", "න"], ["ඳ", "ර"], "ල", ["ව", "ෆ"], ["ก", "ะ"], ["า", "ำ"], ["เ", "ๆ"], ["ກ", "ຂ"], "ຄ", ["ງ", "ຈ"], "ຊ", "ຍ", ["ດ", "ທ"], ["ນ", "ຟ"], ["ມ", "ຣ"], "ລ", "ວ", ["ສ", "ຫ"], ["ອ", "ະ"], ["າ", "ຳ"], "ຽ", ["ເ", "ໄ"], "ໆ", ["ໜ", "ໟ"], "ༀ", ["ཀ", "ཇ"], ["ཉ", "ཬ"], ["ྈ", "ྌ"], ["က", "ဪ"], "ဿ", ["ၐ", "ၕ"], ["ၚ", "ၝ"], "ၡ", ["ၥ", "ၦ"], ["ၮ", "ၰ"], ["ၵ", "ႁ"], "ႎ", ["Ⴀ", "Ⴥ"], "Ⴧ", "Ⴭ", ["ა", "ჺ"], ["ჼ", "ቈ"], ["ቊ", "ቍ"], ["ቐ", "ቖ"], "ቘ", ["ቚ", "ቝ"], ["በ", "ኈ"], ["ኊ", "ኍ"], ["ነ", "ኰ"], ["ኲ", "ኵ"], ["ኸ", "ኾ"], "ዀ", ["ዂ", "ዅ"], ["ወ", "ዖ"], ["ዘ", "ጐ"], ["ጒ", "ጕ"], ["ጘ", "ፚ"], ["ᎀ", "ᎏ"], ["Ꭰ", "Ᏽ"], ["ᏸ", "ᏽ"], ["ᐁ", "ᙬ"], ["ᙯ", "ᙿ"], ["ᚁ", "ᚚ"], ["ᚠ", "ᛪ"], ["ᛮ", "ᛸ"], ["ᜀ", "ᜌ"], ["ᜎ", "ᜑ"], ["ᜠ", "ᜱ"], ["ᝀ", "ᝑ"], ["ᝠ", "ᝬ"], ["ᝮ", "ᝰ"], ["ក", "ឳ"], "ៗ", "ៜ", ["ᠠ", "ᡸ"], ["ᢀ", "ᢄ"], ["ᢇ", "ᢨ"], "ᢪ", ["ᢰ", "ᣵ"], ["ᤀ", "ᤞ"], ["ᥐ", "ᥭ"], ["ᥰ", "ᥴ"], ["ᦀ", "ᦫ"], ["ᦰ", "ᧉ"], ["ᨀ", "ᨖ"], ["ᨠ", "ᩔ"], "ᪧ", ["ᬅ", "ᬳ"], ["ᭅ", "ᭋ"], ["ᮃ", "ᮠ"], ["ᮮ", "ᮯ"], ["ᮺ", "ᯥ"], ["ᰀ", "ᰣ"], ["ᱍ", "ᱏ"], ["ᱚ", "ᱽ"], ["ᲀ", "ᲈ"], ["Ა", "Ჺ"], ["Ჽ", "Ჿ"], ["ᳩ", "ᳬ"], ["ᳮ", "ᳱ"], ["ᳵ", "ᳶ"], ["ᴀ", "ᶿ"], ["Ḁ", "ἕ"], ["Ἐ", "Ἕ"], ["ἠ", "ὅ"], ["Ὀ", "Ὅ"], ["ὐ", "ὗ"], "Ὑ", "Ὓ", "Ὕ", ["Ὗ", "ώ"], ["ᾀ", "ᾴ"], ["ᾶ", "ᾼ"], "ι", ["ῂ", "ῄ"], ["ῆ", "ῌ"], ["ῐ", "ΐ"], ["ῖ", "Ί"], ["ῠ", "Ῥ"], ["ῲ", "ῴ"], ["ῶ", "ῼ"], "ⁱ", "ⁿ", ["ₐ", "ₜ"], "ℂ", "ℇ", ["ℊ", "ℓ"], "ℕ", ["ℙ", "ℝ"], "ℤ", "Ω", "ℨ", ["K", "ℭ"], ["ℯ", "ℹ"], ["ℼ", "ℿ"], ["ⅅ", "ⅉ"], "ⅎ", ["Ⅰ", "ↈ"], ["Ⰰ", "Ⱞ"], ["ⰰ", "ⱞ"], ["Ⱡ", "ⳤ"], ["Ⳬ", "ⳮ"], ["Ⳳ", "ⳳ"], ["ⴀ", "ⴥ"], "ⴧ", "ⴭ", ["ⴰ", "ⵧ"], "ⵯ", ["ⶀ", "ⶖ"], ["ⶠ", "ⶦ"], ["ⶨ", "ⶮ"], ["ⶰ", "ⶶ"], ["ⶸ", "ⶾ"], ["ⷀ", "ⷆ"], ["ⷈ", "ⷎ"], ["ⷐ", "ⷖ"], ["ⷘ", "ⷞ"], "ⸯ", ["々", "〇"], ["〡", "〩"], ["〱", "〵"], ["〸", "〼"], ["ぁ", "ゖ"], ["ゝ", "ゟ"], ["ァ", "ヺ"], ["ー", "ヿ"], ["ㄅ", "ㄯ"], ["ㄱ", "ㆎ"], ["ㆠ", "ㆺ"], ["ㇰ", "ㇿ"], ["㐀", "䶵"], ["一", "鿯"], ["ꀀ", "ꒌ"], ["ꓐ", "ꓽ"], ["ꔀ", "ꘌ"], ["ꘐ", "ꘟ"], ["ꘪ", "ꘫ"], ["Ꙁ", "ꙮ"], ["ꙿ", "ꚝ"], ["ꚠ", "ꛯ"], ["ꜗ", "ꜟ"], ["Ꜣ", "ꞈ"], ["Ꞌ", "ꞹ"], ["ꟷ", "ꠁ"], ["ꠃ", "ꠅ"], ["ꠇ", "ꠊ"], ["ꠌ", "ꠢ"], ["ꡀ", "ꡳ"], ["ꢂ", "ꢳ"], ["ꣲ", "ꣷ"], "ꣻ", ["ꣽ", "ꣾ"], ["ꤊ", "ꤥ"], ["ꤰ", "ꥆ"], ["ꥠ", "ꥼ"], ["ꦄ", "ꦲ"], "ꧏ", ["ꧠ", "ꧤ"], ["ꧦ", "ꧯ"], ["ꧺ", "ꧾ"], ["ꨀ", "ꨨ"], ["ꩀ", "ꩂ"], ["ꩄ", "ꩋ"], ["ꩠ", "ꩶ"], "ꩺ", ["ꩾ", "ꪯ"], "ꪱ", ["ꪵ", "ꪶ"], ["ꪹ", "ꪽ"], "ꫀ", "ꫂ", ["ꫛ", "ꫝ"], ["ꫠ", "ꫪ"], ["ꫲ", "ꫴ"], ["ꬁ", "ꬆ"], ["ꬉ", "ꬎ"], ["ꬑ", "ꬖ"], ["ꬠ", "ꬦ"], ["ꬨ", "ꬮ"], ["ꬰ", "ꭚ"], ["ꭜ", "ꭥ"], ["ꭰ", "ꯢ"], ["가", "힣"], ["ힰ", "ퟆ"], ["ퟋ", "ퟻ"], ["豈", "舘"], ["並", "龎"], ["ﬀ", "ﬆ"], ["ﬓ", "ﬗ"], "יִ", ["ײַ", "ﬨ"], ["שׁ", "זּ"], ["טּ", "לּ"], "מּ", ["נּ", "סּ"], ["ףּ", "פּ"], ["צּ", "ﮱ"], ["ﯓ", "ﴽ"], ["ﵐ", "ﶏ"], ["ﶒ", "ﷇ"], ["ﷰ", "ﷻ"], ["ﹰ", "ﹴ"], ["ﹶ", "ﻼ"], ["Ａ", "Ｚ"], ["ａ", "ｚ"], ["ｦ", "ﾾ"], ["ￂ", "ￇ"], ["ￊ", "ￏ"], ["ￒ", "ￗ"], ["ￚ", "ￜ"]], false, false);
    var peg$e49 = peg$classExpectation([["a", "z"], "µ", ["ß", "ö"], ["ø", "ÿ"], "ā", "ă", "ą", "ć", "ĉ", "ċ", "č", "ď", "đ", "ē", "ĕ", "ė", "ę", "ě", "ĝ", "ğ", "ġ", "ģ", "ĥ", "ħ", "ĩ", "ī", "ĭ", "į", "ı", "ĳ", "ĵ", ["ķ", "ĸ"], "ĺ", "ļ", "ľ", "ŀ", "ł", "ń", "ņ", ["ň", "ŉ"], "ŋ", "ō", "ŏ", "ő", "œ", "ŕ", "ŗ", "ř", "ś", "ŝ", "ş", "š", "ţ", "ť", "ŧ", "ũ", "ū", "ŭ", "ů", "ű", "ų", "ŵ", "ŷ", "ź", "ż", ["ž", "ƀ"], "ƃ", "ƅ", "ƈ", ["ƌ", "ƍ"], "ƒ", "ƕ", ["ƙ", "ƛ"], "ƞ", "ơ", "ƣ", "ƥ", "ƨ", ["ƪ", "ƫ"], "ƭ", "ư", "ƴ", "ƶ", ["ƹ", "ƺ"], ["ƽ", "ƿ"], "ǆ", "ǉ", "ǌ", "ǎ", "ǐ", "ǒ", "ǔ", "ǖ", "ǘ", "ǚ", ["ǜ", "ǝ"], "ǟ", "ǡ", "ǣ", "ǥ", "ǧ", "ǩ", "ǫ", "ǭ", ["ǯ", "ǰ"], "ǳ", "ǵ", "ǹ", "ǻ", "ǽ", "ǿ", "ȁ", "ȃ", "ȅ", "ȇ", "ȉ", "ȋ", "ȍ", "ȏ", "ȑ", "ȓ", "ȕ", "ȗ", "ș", "ț", "ȝ", "ȟ", "ȡ", "ȣ", "ȥ", "ȧ", "ȩ", "ȫ", "ȭ", "ȯ", "ȱ", ["ȳ", "ȹ"], "ȼ", ["ȿ", "ɀ"], "ɂ", "ɇ", "ɉ", "ɋ", "ɍ", ["ɏ", "ʓ"], ["ʕ", "ʯ"], "ͱ", "ͳ", "ͷ", ["ͻ", "ͽ"], "ΐ", ["ά", "ώ"], ["ϐ", "ϑ"], ["ϕ", "ϗ"], "ϙ", "ϛ", "ϝ", "ϟ", "ϡ", "ϣ", "ϥ", "ϧ", "ϩ", "ϫ", "ϭ", ["ϯ", "ϳ"], "ϵ", "ϸ", ["ϻ", "ϼ"], ["а", "џ"], "ѡ", "ѣ", "ѥ", "ѧ", "ѩ", "ѫ", "ѭ", "ѯ", "ѱ", "ѳ", "ѵ", "ѷ", "ѹ", "ѻ", "ѽ", "ѿ", "ҁ", "ҋ", "ҍ", "ҏ", "ґ", "ғ", "ҕ", "җ", "ҙ", "қ", "ҝ", "ҟ", "ҡ", "ң", "ҥ", "ҧ", "ҩ", "ҫ", "ҭ", "ү", "ұ", "ҳ", "ҵ", "ҷ", "ҹ", "һ", "ҽ", "ҿ", "ӂ", "ӄ", "ӆ", "ӈ", "ӊ", "ӌ", ["ӎ", "ӏ"], "ӑ", "ӓ", "ӕ", "ӗ", "ә", "ӛ", "ӝ", "ӟ", "ӡ", "ӣ", "ӥ", "ӧ", "ө", "ӫ", "ӭ", "ӯ", "ӱ", "ӳ", "ӵ", "ӷ", "ӹ", "ӻ", "ӽ", "ӿ", "ԁ", "ԃ", "ԅ", "ԇ", "ԉ", "ԋ", "ԍ", "ԏ", "ԑ", "ԓ", "ԕ", "ԗ", "ԙ", "ԛ", "ԝ", "ԟ", "ԡ", "ԣ", "ԥ", "ԧ", "ԩ", "ԫ", "ԭ", "ԯ", ["ՠ", "ֈ"], ["ა", "ჺ"], ["ჽ", "ჿ"], ["ᏸ", "ᏽ"], ["ᲀ", "ᲈ"], ["ᴀ", "ᴫ"], ["ᵫ", "ᵷ"], ["ᵹ", "ᶚ"], "ḁ", "ḃ", "ḅ", "ḇ", "ḉ", "ḋ", "ḍ", "ḏ", "ḑ", "ḓ", "ḕ", "ḗ", "ḙ", "ḛ", "ḝ", "ḟ", "ḡ", "ḣ", "ḥ", "ḧ", "ḩ", "ḫ", "ḭ", "ḯ", "ḱ", "ḳ", "ḵ", "ḷ", "ḹ", "ḻ", "ḽ", "ḿ", "ṁ", "ṃ", "ṅ", "ṇ", "ṉ", "ṋ", "ṍ", "ṏ", "ṑ", "ṓ", "ṕ", "ṗ", "ṙ", "ṛ", "ṝ", "ṟ", "ṡ", "ṣ", "ṥ", "ṧ", "ṩ", "ṫ", "ṭ", "ṯ", "ṱ", "ṳ", "ṵ", "ṷ", "ṹ", "ṻ", "ṽ", "ṿ", "ẁ", "ẃ", "ẅ", "ẇ", "ẉ", "ẋ", "ẍ", "ẏ", "ẑ", "ẓ", ["ẕ", "ẝ"], "ẟ", "ạ", "ả", "ấ", "ầ", "ẩ", "ẫ", "ậ", "ắ", "ằ", "ẳ", "ẵ", "ặ", "ẹ", "ẻ", "ẽ", "ế", "ề", "ể", "ễ", "ệ", "ỉ", "ị", "ọ", "ỏ", "ố", "ồ", "ổ", "ỗ", "ộ", "ớ", "ờ", "ở", "ỡ", "ợ", "ụ", "ủ", "ứ", "ừ", "ử", "ữ", "ự", "ỳ", "ỵ", "ỷ", "ỹ", "ỻ", "ỽ", ["ỿ", "ἇ"], ["ἐ", "ἕ"], ["ἠ", "ἧ"], ["ἰ", "ἷ"], ["ὀ", "ὅ"], ["ὐ", "ὗ"], ["ὠ", "ὧ"], ["ὰ", "ώ"], ["ᾀ", "ᾇ"], ["ᾐ", "ᾗ"], ["ᾠ", "ᾧ"], ["ᾰ", "ᾴ"], ["ᾶ", "ᾷ"], "ι", ["ῂ", "ῄ"], ["ῆ", "ῇ"], ["ῐ", "ΐ"], ["ῖ", "ῗ"], ["ῠ", "ῧ"], ["ῲ", "ῴ"], ["ῶ", "ῷ"], "ℊ", ["ℎ", "ℏ"], "ℓ", "ℯ", "ℴ", "ℹ", ["ℼ", "ℽ"], ["ⅆ", "ⅉ"], "ⅎ", "ↄ", ["ⰰ", "ⱞ"], "ⱡ", ["ⱥ", "ⱦ"], "ⱨ", "ⱪ", "ⱬ", "ⱱ", ["ⱳ", "ⱴ"], ["ⱶ", "ⱻ"], "ⲁ", "ⲃ", "ⲅ", "ⲇ", "ⲉ", "ⲋ", "ⲍ", "ⲏ", "ⲑ", "ⲓ", "ⲕ", "ⲗ", "ⲙ", "ⲛ", "ⲝ", "ⲟ", "ⲡ", "ⲣ", "ⲥ", "ⲧ", "ⲩ", "ⲫ", "ⲭ", "ⲯ", "ⲱ", "ⲳ", "ⲵ", "ⲷ", "ⲹ", "ⲻ", "ⲽ", "ⲿ", "ⳁ", "ⳃ", "ⳅ", "ⳇ", "ⳉ", "ⳋ", "ⳍ", "ⳏ", "ⳑ", "ⳓ", "ⳕ", "ⳗ", "ⳙ", "ⳛ", "ⳝ", "ⳟ", "ⳡ", ["ⳣ", "ⳤ"], "ⳬ", "ⳮ", "ⳳ", ["ⴀ", "ⴥ"], "ⴧ", "ⴭ", "ꙁ", "ꙃ", "ꙅ", "ꙇ", "ꙉ", "ꙋ", "ꙍ", "ꙏ", "ꙑ", "ꙓ", "ꙕ", "ꙗ", "ꙙ", "ꙛ", "ꙝ", "ꙟ", "ꙡ", "ꙣ", "ꙥ", "ꙧ", "ꙩ", "ꙫ", "ꙭ", "ꚁ", "ꚃ", "ꚅ", "ꚇ", "ꚉ", "ꚋ", "ꚍ", "ꚏ", "ꚑ", "ꚓ", "ꚕ", "ꚗ", "ꚙ", "ꚛ", "ꜣ", "ꜥ", "ꜧ", "ꜩ", "ꜫ", "ꜭ", ["ꜯ", "ꜱ"], "ꜳ", "ꜵ", "ꜷ", "ꜹ", "ꜻ", "ꜽ", "ꜿ", "ꝁ", "ꝃ", "ꝅ", "ꝇ", "ꝉ", "ꝋ", "ꝍ", "ꝏ", "ꝑ", "ꝓ", "ꝕ", "ꝗ", "ꝙ", "ꝛ", "ꝝ", "ꝟ", "ꝡ", "ꝣ", "ꝥ", "ꝧ", "ꝩ", "ꝫ", "ꝭ", "ꝯ", ["ꝱ", "ꝸ"], "ꝺ", "ꝼ", "ꝿ", "ꞁ", "ꞃ", "ꞅ", "ꞇ", "ꞌ", "ꞎ", "ꞑ", ["ꞓ", "ꞕ"], "ꞗ", "ꞙ", "ꞛ", "ꞝ", "ꞟ", "ꞡ", "ꞣ", "ꞥ", "ꞧ", "ꞩ", "ꞯ", "ꞵ", "ꞷ", "ꞹ", "ꟺ", ["ꬰ", "ꭚ"], ["ꭠ", "ꭥ"], ["ꭰ", "ꮿ"], ["ﬀ", "ﬆ"], ["ﬓ", "ﬗ"], ["ａ", "ｚ"]], false, false);
    var peg$e50 = peg$classExpectation([["ʰ", "ˁ"], ["ˆ", "ˑ"], ["ˠ", "ˤ"], "ˬ", "ˮ", "ʹ", "ͺ", "ՙ", "ـ", ["ۥ", "ۦ"], ["ߴ", "ߵ"], "ߺ", "ࠚ", "ࠤ", "ࠨ", "ॱ", "ๆ", "ໆ", "ჼ", "ៗ", "ᡃ", "ᪧ", ["ᱸ", "ᱽ"], ["ᴬ", "ᵪ"], "ᵸ", ["ᶛ", "ᶿ"], "ⁱ", "ⁿ", ["ₐ", "ₜ"], ["ⱼ", "ⱽ"], "ⵯ", "ⸯ", "々", ["〱", "〵"], "〻", ["ゝ", "ゞ"], ["ー", "ヾ"], "ꀕ", ["ꓸ", "ꓽ"], "ꘌ", "ꙿ", ["ꚜ", "ꚝ"], ["ꜗ", "ꜟ"], "ꝰ", "ꞈ", ["ꟸ", "ꟹ"], "ꧏ", "ꧦ", "ꩰ", "ꫝ", ["ꫳ", "ꫴ"], ["ꭜ", "ꭟ"], "ｰ", ["ﾞ", "ﾟ"]], false, false);
    var peg$e51 = peg$classExpectation(["ª", "º", "ƻ", ["ǀ", "ǃ"], "ʔ", ["א", "ת"], ["ׯ", "ײ"], ["ؠ", "ؿ"], ["ف", "ي"], ["ٮ", "ٯ"], ["ٱ", "ۓ"], "ە", ["ۮ", "ۯ"], ["ۺ", "ۼ"], "ۿ", "ܐ", ["ܒ", "ܯ"], ["ݍ", "ޥ"], "ޱ", ["ߊ", "ߪ"], ["ࠀ", "ࠕ"], ["ࡀ", "ࡘ"], ["ࡠ", "ࡪ"], ["ࢠ", "ࢴ"], ["ࢶ", "ࢽ"], ["ऄ", "ह"], "ऽ", "ॐ", ["क़", "ॡ"], ["ॲ", "ঀ"], ["অ", "ঌ"], ["এ", "ঐ"], ["ও", "ন"], ["প", "র"], "ল", ["শ", "হ"], "ঽ", "ৎ", ["ড়", "ঢ়"], ["য়", "ৡ"], ["ৰ", "ৱ"], "ৼ", ["ਅ", "ਊ"], ["ਏ", "ਐ"], ["ਓ", "ਨ"], ["ਪ", "ਰ"], ["ਲ", "ਲ਼"], ["ਵ", "ਸ਼"], ["ਸ", "ਹ"], ["ਖ਼", "ੜ"], "ਫ਼", ["ੲ", "ੴ"], ["અ", "ઍ"], ["એ", "ઑ"], ["ઓ", "ન"], ["પ", "ર"], ["લ", "ળ"], ["વ", "હ"], "ઽ", "ૐ", ["ૠ", "ૡ"], "ૹ", ["ଅ", "ଌ"], ["ଏ", "ଐ"], ["ଓ", "ନ"], ["ପ", "ର"], ["ଲ", "ଳ"], ["ଵ", "ହ"], "ଽ", ["ଡ଼", "ଢ଼"], ["ୟ", "ୡ"], "ୱ", "ஃ", ["அ", "ஊ"], ["எ", "ஐ"], ["ஒ", "க"], ["ங", "ச"], "ஜ", ["ஞ", "ட"], ["ண", "த"], ["ந", "ப"], ["ம", "ஹ"], "ௐ", ["అ", "ఌ"], ["ఎ", "ఐ"], ["ఒ", "న"], ["ప", "హ"], "ఽ", ["ౘ", "ౚ"], ["ౠ", "ౡ"], "ಀ", ["ಅ", "ಌ"], ["ಎ", "ಐ"], ["ಒ", "ನ"], ["ಪ", "ಳ"], ["ವ", "ಹ"], "ಽ", "ೞ", ["ೠ", "ೡ"], ["ೱ", "ೲ"], ["അ", "ഌ"], ["എ", "ഐ"], ["ഒ", "ഺ"], "ഽ", "ൎ", ["ൔ", "ൖ"], ["ൟ", "ൡ"], ["ൺ", "ൿ"], ["අ", "ඖ"], ["ක", "න"], ["ඳ", "ර"], "ල", ["ව", "ෆ"], ["ก", "ะ"], ["า", "ำ"], ["เ", "ๅ"], ["ກ", "ຂ"], "ຄ", ["ງ", "ຈ"], "ຊ", "ຍ", ["ດ", "ທ"], ["ນ", "ຟ"], ["ມ", "ຣ"], "ລ", "ວ", ["ສ", "ຫ"], ["ອ", "ະ"], ["າ", "ຳ"], "ຽ", ["ເ", "ໄ"], ["ໜ", "ໟ"], "ༀ", ["ཀ", "ཇ"], ["ཉ", "ཬ"], ["ྈ", "ྌ"], ["က", "ဪ"], "ဿ", ["ၐ", "ၕ"], ["ၚ", "ၝ"], "ၡ", ["ၥ", "ၦ"], ["ၮ", "ၰ"], ["ၵ", "ႁ"], "ႎ", ["ᄀ", "ቈ"], ["ቊ", "ቍ"], ["ቐ", "ቖ"], "ቘ", ["ቚ", "ቝ"], ["በ", "ኈ"], ["ኊ", "ኍ"], ["ነ", "ኰ"], ["ኲ", "ኵ"], ["ኸ", "ኾ"], "ዀ", ["ዂ", "ዅ"], ["ወ", "ዖ"], ["ዘ", "ጐ"], ["ጒ", "ጕ"], ["ጘ", "ፚ"], ["ᎀ", "ᎏ"], ["ᐁ", "ᙬ"], ["ᙯ", "ᙿ"], ["ᚁ", "ᚚ"], ["ᚠ", "ᛪ"], ["ᛱ", "ᛸ"], ["ᜀ", "ᜌ"], ["ᜎ", "ᜑ"], ["ᜠ", "ᜱ"], ["ᝀ", "ᝑ"], ["ᝠ", "ᝬ"], ["ᝮ", "ᝰ"], ["ក", "ឳ"], "ៜ", ["ᠠ", "ᡂ"], ["ᡄ", "ᡸ"], ["ᢀ", "ᢄ"], ["ᢇ", "ᢨ"], "ᢪ", ["ᢰ", "ᣵ"], ["ᤀ", "ᤞ"], ["ᥐ", "ᥭ"], ["ᥰ", "ᥴ"], ["ᦀ", "ᦫ"], ["ᦰ", "ᧉ"], ["ᨀ", "ᨖ"], ["ᨠ", "ᩔ"], ["ᬅ", "ᬳ"], ["ᭅ", "ᭋ"], ["ᮃ", "ᮠ"], ["ᮮ", "ᮯ"], ["ᮺ", "ᯥ"], ["ᰀ", "ᰣ"], ["ᱍ", "ᱏ"], ["ᱚ", "ᱷ"], ["ᳩ", "ᳬ"], ["ᳮ", "ᳱ"], ["ᳵ", "ᳶ"], ["ℵ", "ℸ"], ["ⴰ", "ⵧ"], ["ⶀ", "ⶖ"], ["ⶠ", "ⶦ"], ["ⶨ", "ⶮ"], ["ⶰ", "ⶶ"], ["ⶸ", "ⶾ"], ["ⷀ", "ⷆ"], ["ⷈ", "ⷎ"], ["ⷐ", "ⷖ"], ["ⷘ", "ⷞ"], "〆", "〼", ["ぁ", "ゖ"], "ゟ", ["ァ", "ヺ"], "ヿ", ["ㄅ", "ㄯ"], ["ㄱ", "ㆎ"], ["ㆠ", "ㆺ"], ["ㇰ", "ㇿ"], ["㐀", "䶵"], ["一", "鿯"], ["ꀀ", "ꀔ"], ["ꀖ", "ꒌ"], ["ꓐ", "ꓷ"], ["ꔀ", "ꘋ"], ["ꘐ", "ꘟ"], ["ꘪ", "ꘫ"], "ꙮ", ["ꚠ", "ꛥ"], "ꞏ", "ꟷ", ["ꟻ", "ꠁ"], ["ꠃ", "ꠅ"], ["ꠇ", "ꠊ"], ["ꠌ", "ꠢ"], ["ꡀ", "ꡳ"], ["ꢂ", "ꢳ"], ["ꣲ", "ꣷ"], "ꣻ", ["ꣽ", "ꣾ"], ["ꤊ", "ꤥ"], ["ꤰ", "ꥆ"], ["ꥠ", "ꥼ"], ["ꦄ", "ꦲ"], ["ꧠ", "ꧤ"], ["ꧧ", "ꧯ"], ["ꧺ", "ꧾ"], ["ꨀ", "ꨨ"], ["ꩀ", "ꩂ"], ["ꩄ", "ꩋ"], ["ꩠ", "ꩯ"], ["ꩱ", "ꩶ"], "ꩺ", ["ꩾ", "ꪯ"], "ꪱ", ["ꪵ", "ꪶ"], ["ꪹ", "ꪽ"], "ꫀ", "ꫂ", ["ꫛ", "ꫜ"], ["ꫠ", "ꫪ"], "ꫲ", ["ꬁ", "ꬆ"], ["ꬉ", "ꬎ"], ["ꬑ", "ꬖ"], ["ꬠ", "ꬦ"], ["ꬨ", "ꬮ"], ["ꯀ", "ꯢ"], ["가", "힣"], ["ힰ", "ퟆ"], ["ퟋ", "ퟻ"], ["豈", "舘"], ["並", "龎"], "יִ", ["ײַ", "ﬨ"], ["שׁ", "זּ"], ["טּ", "לּ"], "מּ", ["נּ", "סּ"], ["ףּ", "פּ"], ["צּ", "ﮱ"], ["ﯓ", "ﴽ"], ["ﵐ", "ﶏ"], ["ﶒ", "ﷇ"], ["ﷰ", "ﷻ"], ["ﹰ", "ﹴ"], ["ﹶ", "ﻼ"], ["ｦ", "ｯ"], ["ｱ", "ﾝ"], ["ﾠ", "ﾾ"], ["ￂ", "ￇ"], ["ￊ", "ￏ"], ["ￒ", "ￗ"], ["ￚ", "ￜ"]], false, false);
    var peg$e52 = peg$classExpectation(["ǅ", "ǈ", "ǋ", "ǲ", ["ᾈ", "ᾏ"], ["ᾘ", "ᾟ"], ["ᾨ", "ᾯ"], "ᾼ", "ῌ", "ῼ"], false, false);
    var peg$e53 = peg$classExpectation([["A", "Z"], ["À", "Ö"], ["Ø", "Þ"], "Ā", "Ă", "Ą", "Ć", "Ĉ", "Ċ", "Č", "Ď", "Đ", "Ē", "Ĕ", "Ė", "Ę", "Ě", "Ĝ", "Ğ", "Ġ", "Ģ", "Ĥ", "Ħ", "Ĩ", "Ī", "Ĭ", "Į", "İ", "Ĳ", "Ĵ", "Ķ", "Ĺ", "Ļ", "Ľ", "Ŀ", "Ł", "Ń", "Ņ", "Ň", "Ŋ", "Ō", "Ŏ", "Ő", "Œ", "Ŕ", "Ŗ", "Ř", "Ś", "Ŝ", "Ş", "Š", "Ţ", "Ť", "Ŧ", "Ũ", "Ū", "Ŭ", "Ů", "Ű", "Ų", "Ŵ", "Ŷ", ["Ÿ", "Ź"], "Ż", "Ž", ["Ɓ", "Ƃ"], "Ƅ", ["Ɔ", "Ƈ"], ["Ɖ", "Ƌ"], ["Ǝ", "Ƒ"], ["Ɠ", "Ɣ"], ["Ɩ", "Ƙ"], ["Ɯ", "Ɲ"], ["Ɵ", "Ơ"], "Ƣ", "Ƥ", ["Ʀ", "Ƨ"], "Ʃ", "Ƭ", ["Ʈ", "Ư"], ["Ʊ", "Ƴ"], "Ƶ", ["Ʒ", "Ƹ"], "Ƽ", "Ǆ", "Ǉ", "Ǌ", "Ǎ", "Ǐ", "Ǒ", "Ǔ", "Ǖ", "Ǘ", "Ǚ", "Ǜ", "Ǟ", "Ǡ", "Ǣ", "Ǥ", "Ǧ", "Ǩ", "Ǫ", "Ǭ", "Ǯ", "Ǳ", "Ǵ", ["Ƕ", "Ǹ"], "Ǻ", "Ǽ", "Ǿ", "Ȁ", "Ȃ", "Ȅ", "Ȇ", "Ȉ", "Ȋ", "Ȍ", "Ȏ", "Ȑ", "Ȓ", "Ȕ", "Ȗ", "Ș", "Ț", "Ȝ", "Ȟ", "Ƞ", "Ȣ", "Ȥ", "Ȧ", "Ȩ", "Ȫ", "Ȭ", "Ȯ", "Ȱ", "Ȳ", ["Ⱥ", "Ȼ"], ["Ƚ", "Ⱦ"], "Ɂ", ["Ƀ", "Ɇ"], "Ɉ", "Ɋ", "Ɍ", "Ɏ", "Ͱ", "Ͳ", "Ͷ", "Ϳ", "Ά", ["Έ", "Ί"], "Ό", ["Ύ", "Ώ"], ["Α", "Ρ"], ["Σ", "Ϋ"], "Ϗ", ["ϒ", "ϔ"], "Ϙ", "Ϛ", "Ϝ", "Ϟ", "Ϡ", "Ϣ", "Ϥ", "Ϧ", "Ϩ", "Ϫ", "Ϭ", "Ϯ", "ϴ", "Ϸ", ["Ϲ", "Ϻ"], ["Ͻ", "Я"], "Ѡ", "Ѣ", "Ѥ", "Ѧ", "Ѩ", "Ѫ", "Ѭ", "Ѯ", "Ѱ", "Ѳ", "Ѵ", "Ѷ", "Ѹ", "Ѻ", "Ѽ", "Ѿ", "Ҁ", "Ҋ", "Ҍ", "Ҏ", "Ґ", "Ғ", "Ҕ", "Җ", "Ҙ", "Қ", "Ҝ", "Ҟ", "Ҡ", "Ң", "Ҥ", "Ҧ", "Ҩ", "Ҫ", "Ҭ", "Ү", "Ұ", "Ҳ", "Ҵ", "Ҷ", "Ҹ", "Һ", "Ҽ", "Ҿ", ["Ӏ", "Ӂ"], "Ӄ", "Ӆ", "Ӈ", "Ӊ", "Ӌ", "Ӎ", "Ӑ", "Ӓ", "Ӕ", "Ӗ", "Ә", "Ӛ", "Ӝ", "Ӟ", "Ӡ", "Ӣ", "Ӥ", "Ӧ", "Ө", "Ӫ", "Ӭ", "Ӯ", "Ӱ", "Ӳ", "Ӵ", "Ӷ", "Ӹ", "Ӻ", "Ӽ", "Ӿ", "Ԁ", "Ԃ", "Ԅ", "Ԇ", "Ԉ", "Ԋ", "Ԍ", "Ԏ", "Ԑ", "Ԓ", "Ԕ", "Ԗ", "Ԙ", "Ԛ", "Ԝ", "Ԟ", "Ԡ", "Ԣ", "Ԥ", "Ԧ", "Ԩ", "Ԫ", "Ԭ", "Ԯ", ["Ա", "Ֆ"], ["Ⴀ", "Ⴥ"], "Ⴧ", "Ⴭ", ["Ꭰ", "Ᏽ"], ["Ა", "Ჺ"], ["Ჽ", "Ჿ"], "Ḁ", "Ḃ", "Ḅ", "Ḇ", "Ḉ", "Ḋ", "Ḍ", "Ḏ", "Ḑ", "Ḓ", "Ḕ", "Ḗ", "Ḙ", "Ḛ", "Ḝ", "Ḟ", "Ḡ", "Ḣ", "Ḥ", "Ḧ", "Ḩ", "Ḫ", "Ḭ", "Ḯ", "Ḱ", "Ḳ", "Ḵ", "Ḷ", "Ḹ", "Ḻ", "Ḽ", "Ḿ", "Ṁ", "Ṃ", "Ṅ", "Ṇ", "Ṉ", "Ṋ", "Ṍ", "Ṏ", "Ṑ", "Ṓ", "Ṕ", "Ṗ", "Ṙ", "Ṛ", "Ṝ", "Ṟ", "Ṡ", "Ṣ", "Ṥ", "Ṧ", "Ṩ", "Ṫ", "Ṭ", "Ṯ", "Ṱ", "Ṳ", "Ṵ", "Ṷ", "Ṹ", "Ṻ", "Ṽ", "Ṿ", "Ẁ", "Ẃ", "Ẅ", "Ẇ", "Ẉ", "Ẋ", "Ẍ", "Ẏ", "Ẑ", "Ẓ", "Ẕ", "ẞ", "Ạ", "Ả", "Ấ", "Ầ", "Ẩ", "Ẫ", "Ậ", "Ắ", "Ằ", "Ẳ", "Ẵ", "Ặ", "Ẹ", "Ẻ", "Ẽ", "Ế", "Ề", "Ể", "Ễ", "Ệ", "Ỉ", "Ị", "Ọ", "Ỏ", "Ố", "Ồ", "Ổ", "Ỗ", "Ộ", "Ớ", "Ờ", "Ở", "Ỡ", "Ợ", "Ụ", "Ủ", "Ứ", "Ừ", "Ử", "Ữ", "Ự", "Ỳ", "Ỵ", "Ỷ", "Ỹ", "Ỻ", "Ỽ", "Ỿ", ["Ἀ", "Ἇ"], ["Ἐ", "Ἕ"], ["Ἠ", "Ἧ"], ["Ἰ", "Ἷ"], ["Ὀ", "Ὅ"], "Ὑ", "Ὓ", "Ὕ", "Ὗ", ["Ὠ", "Ὧ"], ["Ᾰ", "Ά"], ["Ὲ", "Ή"], ["Ῐ", "Ί"], ["Ῠ", "Ῥ"], ["Ὸ", "Ώ"], "ℂ", "ℇ", ["ℋ", "ℍ"], ["ℐ", "ℒ"], "ℕ", ["ℙ", "ℝ"], "ℤ", "Ω", "ℨ", ["K", "ℭ"], ["ℰ", "ℳ"], ["ℾ", "ℿ"], "ⅅ", "Ↄ", ["Ⰰ", "Ⱞ"], "Ⱡ", ["Ɫ", "Ɽ"], "Ⱨ", "Ⱪ", "Ⱬ", ["Ɑ", "Ɒ"], "Ⱳ", "Ⱶ", ["Ȿ", "Ⲁ"], "Ⲃ", "Ⲅ", "Ⲇ", "Ⲉ", "Ⲋ", "Ⲍ", "Ⲏ", "Ⲑ", "Ⲓ", "Ⲕ", "Ⲗ", "Ⲙ", "Ⲛ", "Ⲝ", "Ⲟ", "Ⲡ", "Ⲣ", "Ⲥ", "Ⲧ", "Ⲩ", "Ⲫ", "Ⲭ", "Ⲯ", "Ⲱ", "Ⲳ", "Ⲵ", "Ⲷ", "Ⲹ", "Ⲻ", "Ⲽ", "Ⲿ", "Ⳁ", "Ⳃ", "Ⳅ", "Ⳇ", "Ⳉ", "Ⳋ", "Ⳍ", "Ⳏ", "Ⳑ", "Ⳓ", "Ⳕ", "Ⳗ", "Ⳙ", "Ⳛ", "Ⳝ", "Ⳟ", "Ⳡ", "Ⳣ", "Ⳬ", "Ⳮ", "Ⳳ", "Ꙁ", "Ꙃ", "Ꙅ", "Ꙇ", "Ꙉ", "Ꙋ", "Ꙍ", "Ꙏ", "Ꙑ", "Ꙓ", "Ꙕ", "Ꙗ", "Ꙙ", "Ꙛ", "Ꙝ", "Ꙟ", "Ꙡ", "Ꙣ", "Ꙥ", "Ꙧ", "Ꙩ", "Ꙫ", "Ꙭ", "Ꚁ", "Ꚃ", "Ꚅ", "Ꚇ", "Ꚉ", "Ꚋ", "Ꚍ", "Ꚏ", "Ꚑ", "Ꚓ", "Ꚕ", "Ꚗ", "Ꚙ", "Ꚛ", "Ꜣ", "Ꜥ", "Ꜧ", "Ꜩ", "Ꜫ", "Ꜭ", "Ꜯ", "Ꜳ", "Ꜵ", "Ꜷ", "Ꜹ", "Ꜻ", "Ꜽ", "Ꜿ", "Ꝁ", "Ꝃ", "Ꝅ", "Ꝇ", "Ꝉ", "Ꝋ", "Ꝍ", "Ꝏ", "Ꝑ", "Ꝓ", "Ꝕ", "Ꝗ", "Ꝙ", "Ꝛ", "Ꝝ", "Ꝟ", "Ꝡ", "Ꝣ", "Ꝥ", "Ꝧ", "Ꝩ", "Ꝫ", "Ꝭ", "Ꝯ", "Ꝺ", "Ꝼ", ["Ᵹ", "Ꝿ"], "Ꞁ", "Ꞃ", "Ꞅ", "Ꞇ", "Ꞌ", "Ɥ", "Ꞑ", "Ꞓ", "Ꞗ", "Ꞙ", "Ꞛ", "Ꞝ", "Ꞟ", "Ꞡ", "Ꞣ", "Ꞥ", "Ꞧ", "Ꞩ", ["Ɦ", "Ɪ"], ["Ʞ", "Ꞵ"], "Ꞷ", "Ꞹ", ["Ａ", "Ｚ"]], false, false);
    var peg$e54 = peg$classExpectation([["ᛮ", "ᛰ"], ["Ⅰ", "ↂ"], ["ↅ", "ↈ"], "〇", ["〡", "〩"], ["〸", "〺"], ["ꛦ", "ꛯ"]], false, false);
    var peg$f0 = function() {
      return parseFloat(text());
    };
    var peg$f1 = function() {
      return parseInt(text());
    };
    var peg$f2 = function(chars) {
      const s = chars.join("");
      return s === "." || s === "_";
    };
    var peg$f3 = function(chars) {
      return new AtomStub(chars.join(""));
    };
    var peg$f4 = function(s) {
      return s;
    };
    var peg$f5 = function(s, stepsPerCycle) {
      s.arguments_.stepsPerCycle = stepsPerCycle;
      return s;
    };
    var peg$f6 = function(a) {
      return a;
    };
    var peg$f7 = function(s) {
      s.arguments_.alignment = "polymeter_slowcat";
      return s;
    };
    var peg$f8 = function(a) {
      return (x) => x.options_["weight"] = (x.options_["weight"] ?? 1) + (a ?? 2) - 1;
    };
    var peg$f9 = function(a) {
      return (x) => {
        const reps = (x.options_["reps"] ?? 1) + (a ?? 2) - 1;
        x.options_["reps"] = reps;
        x.options_["ops"] = x.options_["ops"].filter((x) => x.type_ !== "replicate");
        x.options_["ops"].push({ type_: "replicate", arguments_: { amount: reps } });
        x.options_["weight"] = reps;
      };
    };
    var peg$f10 = function(p, s, r) {
      return (x) => x.options_["ops"].push({ type_: "bjorklund", arguments_: { pulse: p, step: s, rotation: r } });
    };
    var peg$f11 = function(a) {
      return (x) => x.options_["ops"].push({ type_: "stretch", arguments_: { amount: a, type: "slow" } });
    };
    var peg$f12 = function(a) {
      return (x) => x.options_["ops"].push({ type_: "stretch", arguments_: { amount: a, type: "fast" } });
    };
    var peg$f13 = function(a) {
      return (x) => x.options_["ops"].push({ type_: "degradeBy", arguments_: { amount: a, seed: seed++ } });
    };
    var peg$f14 = function(s) {
      return (x) => x.options_["ops"].push({ type_: "tail", arguments_: { element: s } });
    };
    var peg$f15 = function(s) {
      return (x) => x.options_["ops"].push({ type_: "range", arguments_: { element: s } });
    };
    var peg$f16 = function(s, ops) {
      const result = new ElementStub(s, { ops: [], weight: 1, reps: 1 });
      for (const op of ops) {
        op(result);
      }
      return result;
    };
    var peg$f17 = function(_steps, s) {
      return new PatternStub(s, "fastcat", undefined, !!_steps);
    };
    var peg$f18 = function(tail) {
      return { alignment: "stack", list: tail };
    };
    var peg$f19 = function(tail) {
      return { alignment: "rand", list: tail, seed: seed++ };
    };
    var peg$f20 = function(tail) {
      return { alignment: "feet", list: tail, seed: seed++ };
    };
    var peg$f21 = function(head, tail) {
      if (tail && tail.list.length > 0) {
        return new PatternStub([head, ...tail.list], tail.alignment, tail.seed);
      } else {
        return head;
      }
    };
    var peg$f22 = function(head, tail) {
      return new PatternStub(tail ? [head, ...tail.list] : [head], "polymeter");
    };
    var peg$f23 = function(sc) {
      return sc;
    };
    var peg$f24 = function(s) {
      return { name: "struct", args: { mini: s } };
    };
    var peg$f25 = function(s) {
      return { name: "target", args: { name: s } };
    };
    var peg$f26 = function(p, s, r) {
      return { name: "bjorklund", args: { pulse: p, step: parseInt(s) } };
    };
    var peg$f27 = function(a) {
      return { name: "stretch", args: { amount: a } };
    };
    var peg$f28 = function(a) {
      return { name: "shift", args: { amount: "-" + a } };
    };
    var peg$f29 = function(a) {
      return { name: "shift", args: { amount: a } };
    };
    var peg$f30 = function(a) {
      return { name: "stretch", args: { amount: "1/" + a } };
    };
    var peg$f31 = function(s) {
      return { name: "scale", args: { scale: s.join("") } };
    };
    var peg$f32 = function(s, v) {
      return v;
    };
    var peg$f33 = function(s, ss) {
      ss.unshift(s);
      return new PatternStub(ss, "slowcat");
    };
    var peg$f34 = function(sg) {
      return sg;
    };
    var peg$f35 = function(o, soc) {
      return new OperatorStub(o.name, o.args, soc);
    };
    var peg$f36 = function(sc) {
      return sc;
    };
    var peg$f37 = function(c) {
      return c;
    };
    var peg$f38 = function(v) {
      return new CommandStub("setcps", { value: v });
    };
    var peg$f39 = function(v) {
      return new CommandStub("setcps", { value: v / 120 / 2 });
    };
    var peg$f40 = function() {
      return new CommandStub("hush");
    };
    var peg$currPos = options.peg$currPos | 0;
    var peg$savedPos = peg$currPos;
    var peg$posDetailsCache = [{ line: 1, column: 1 }];
    var peg$maxFailPos = peg$currPos;
    var peg$maxFailExpected = options.peg$maxFailExpected || [];
    var peg$silentFails = options.peg$silentFails | 0;
    var peg$result;
    if (options.startRule) {
      if (!(options.startRule in peg$startRuleFunctions)) {
        throw new Error(`Can't start parsing from rule "` + options.startRule + '".');
      }
      peg$startRuleFunction = peg$startRuleFunctions[options.startRule];
    }
    function text() {
      return input.substring(peg$savedPos, peg$currPos);
    }
    function offset() {
      return peg$savedPos;
    }
    function range() {
      return {
        source: peg$source,
        start: peg$savedPos,
        end: peg$currPos
      };
    }
    function location() {
      return peg$computeLocation(peg$savedPos, peg$currPos);
    }
    function expected(description, location) {
      location = location !== undefined ? location : peg$computeLocation(peg$savedPos, peg$currPos);
      throw peg$buildStructuredError([peg$otherExpectation(description)], input.substring(peg$savedPos, peg$currPos), location);
    }
    function error(message, location) {
      location = location !== undefined ? location : peg$computeLocation(peg$savedPos, peg$currPos);
      throw peg$buildSimpleError(message, location);
    }
    function peg$literalExpectation(text, ignoreCase) {
      return { type: "literal", text, ignoreCase };
    }
    function peg$classExpectation(parts, inverted, ignoreCase) {
      return { type: "class", parts, inverted, ignoreCase };
    }
    function peg$anyExpectation() {
      return { type: "any" };
    }
    function peg$endExpectation() {
      return { type: "end" };
    }
    function peg$otherExpectation(description) {
      return { type: "other", description };
    }
    function peg$computePosDetails(pos) {
      var details = peg$posDetailsCache[pos];
      var p;
      if (details) {
        return details;
      } else {
        if (pos >= peg$posDetailsCache.length) {
          p = peg$posDetailsCache.length - 1;
        } else {
          p = pos;
          while (!peg$posDetailsCache[--p]) {}
        }
        details = peg$posDetailsCache[p];
        details = {
          line: details.line,
          column: details.column
        };
        while (p < pos) {
          if (input.charCodeAt(p) === 10) {
            details.line++;
            details.column = 1;
          } else {
            details.column++;
          }
          p++;
        }
        peg$posDetailsCache[pos] = details;
        return details;
      }
    }
    function peg$computeLocation(startPos, endPos, offset) {
      var startPosDetails = peg$computePosDetails(startPos);
      var endPosDetails = peg$computePosDetails(endPos);
      var res = {
        source: peg$source,
        start: {
          offset: startPos,
          line: startPosDetails.line,
          column: startPosDetails.column
        },
        end: {
          offset: endPos,
          line: endPosDetails.line,
          column: endPosDetails.column
        }
      };
      if (offset && peg$source && typeof peg$source.offset === "function") {
        res.start = peg$source.offset(res.start);
        res.end = peg$source.offset(res.end);
      }
      return res;
    }
    function peg$fail(expected) {
      if (peg$currPos < peg$maxFailPos) {
        return;
      }
      if (peg$currPos > peg$maxFailPos) {
        peg$maxFailPos = peg$currPos;
        peg$maxFailExpected = [];
      }
      peg$maxFailExpected.push(expected);
    }
    function peg$buildSimpleError(message, location) {
      return new peg$SyntaxError(message, null, null, location);
    }
    function peg$buildStructuredError(expected, found, location) {
      return new peg$SyntaxError(peg$SyntaxError.buildMessage(expected, found), expected, found, location);
    }
    function peg$parsestart() {
      var s0;
      s0 = peg$parsestatement();
      return s0;
    }
    function peg$parsenumber() {
      var s0, s1, s2, s3, s4;
      peg$silentFails++;
      s0 = peg$currPos;
      s1 = peg$parseminus();
      if (s1 === peg$FAILED) {
        s1 = null;
      }
      s2 = peg$parseint();
      if (s2 !== peg$FAILED) {
        s3 = peg$parsefrac();
        if (s3 === peg$FAILED) {
          s3 = null;
        }
        s4 = peg$parseexp();
        if (s4 === peg$FAILED) {
          s4 = null;
        }
        peg$savedPos = s0;
        s0 = peg$f0();
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e0);
        }
      }
      return s0;
    }
    function peg$parsedecimal_point() {
      var s0;
      if (input.charCodeAt(peg$currPos) === 46) {
        s0 = peg$c0;
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e1);
        }
      }
      return s0;
    }
    function peg$parsedigit1_9() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r0.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e2);
        }
      }
      return s0;
    }
    function peg$parsee() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r1.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e3);
        }
      }
      return s0;
    }
    function peg$parseexp() {
      var s0, s1, s2, s3, s4;
      s0 = peg$currPos;
      s1 = peg$parsee();
      if (s1 !== peg$FAILED) {
        s2 = input.charAt(peg$currPos);
        if (peg$r2.test(s2)) {
          peg$currPos++;
        } else {
          s2 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e4);
          }
        }
        if (s2 === peg$FAILED) {
          s2 = null;
        }
        s3 = [];
        s4 = peg$parseDIGIT();
        if (s4 !== peg$FAILED) {
          while (s4 !== peg$FAILED) {
            s3.push(s4);
            s4 = peg$parseDIGIT();
          }
        } else {
          s3 = peg$FAILED;
        }
        if (s3 !== peg$FAILED) {
          s1 = [s1, s2, s3];
          s0 = s1;
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsefrac() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsedecimal_point();
      if (s1 !== peg$FAILED) {
        s2 = [];
        s3 = peg$parseDIGIT();
        if (s3 !== peg$FAILED) {
          while (s3 !== peg$FAILED) {
            s2.push(s3);
            s3 = peg$parseDIGIT();
          }
        } else {
          s2 = peg$FAILED;
        }
        if (s2 !== peg$FAILED) {
          s1 = [s1, s2];
          s0 = s1;
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseint() {
      var s0, s1, s2, s3;
      s0 = peg$parsezero();
      if (s0 === peg$FAILED) {
        s0 = peg$currPos;
        s1 = peg$parsedigit1_9();
        if (s1 !== peg$FAILED) {
          s2 = [];
          s3 = peg$parseDIGIT();
          while (s3 !== peg$FAILED) {
            s2.push(s3);
            s3 = peg$parseDIGIT();
          }
          s1 = [s1, s2];
          s0 = s1;
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      }
      return s0;
    }
    function peg$parseintneg() {
      var s0, s1, s2;
      s0 = peg$currPos;
      s1 = peg$parseminus();
      if (s1 === peg$FAILED) {
        s1 = null;
      }
      s2 = peg$parseint();
      if (s2 !== peg$FAILED) {
        peg$savedPos = s0;
        s0 = peg$f1();
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseminus() {
      var s0;
      if (input.charCodeAt(peg$currPos) === 45) {
        s0 = peg$c1;
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e5);
        }
      }
      return s0;
    }
    function peg$parseplus() {
      var s0;
      if (input.charCodeAt(peg$currPos) === 43) {
        s0 = peg$c2;
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e6);
        }
      }
      return s0;
    }
    function peg$parsezero() {
      var s0;
      if (input.charCodeAt(peg$currPos) === 48) {
        s0 = peg$c3;
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e7);
        }
      }
      return s0;
    }
    function peg$parseDIGIT() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r3.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e8);
        }
      }
      return s0;
    }
    function peg$parsews() {
      var s0, s1;
      peg$silentFails++;
      s0 = [];
      s1 = input.charAt(peg$currPos);
      if (peg$r4.test(s1)) {
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e10);
        }
      }
      while (s1 !== peg$FAILED) {
        s0.push(s1);
        s1 = input.charAt(peg$currPos);
        if (peg$r4.test(s1)) {
          peg$currPos++;
        } else {
          s1 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e10);
          }
        }
      }
      peg$silentFails--;
      s1 = peg$FAILED;
      if (peg$silentFails === 0) {
        peg$fail(peg$e9);
      }
      return s0;
    }
    function peg$parsecomma() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsews();
      if (input.charCodeAt(peg$currPos) === 44) {
        s2 = peg$c4;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e11);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        s1 = [s1, s2, s3];
        s0 = s1;
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsepipe() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsews();
      if (input.charCodeAt(peg$currPos) === 124) {
        s2 = peg$c5;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e12);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        s1 = [s1, s2, s3];
        s0 = s1;
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsedot() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsews();
      if (input.charCodeAt(peg$currPos) === 46) {
        s2 = peg$c0;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e1);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        s1 = [s1, s2, s3];
        s0 = s1;
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsequote() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r5.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e13);
        }
      }
      return s0;
    }
    function peg$parsestep_char() {
      var s0, s1;
      peg$silentFails++;
      s0 = input.charAt(peg$currPos);
      if (peg$r6.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e15);
        }
      }
      peg$silentFails--;
      if (s0 === peg$FAILED) {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e14);
        }
      }
      return s0;
    }
    function peg$parsestep() {
      var s0, s1, s2, s3, s4;
      s0 = peg$currPos;
      s1 = peg$parsews();
      s2 = [];
      s3 = peg$parsestep_char();
      if (s3 !== peg$FAILED) {
        while (s3 !== peg$FAILED) {
          s2.push(s3);
          s3 = peg$parsestep_char();
        }
      } else {
        s2 = peg$FAILED;
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        peg$savedPos = peg$currPos;
        s4 = peg$f2(s2);
        if (s4) {
          s4 = peg$FAILED;
        } else {
          s4 = undefined;
        }
        if (s4 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f3(s2);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsesub_cycle() {
      var s0, s1, s2, s3, s4, s5, s6, s7;
      s0 = peg$currPos;
      s1 = peg$parsews();
      if (input.charCodeAt(peg$currPos) === 91) {
        s2 = peg$c6;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e16);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        s4 = peg$parsestack_or_choose();
        if (s4 !== peg$FAILED) {
          s5 = peg$parsews();
          if (input.charCodeAt(peg$currPos) === 93) {
            s6 = peg$c7;
            peg$currPos++;
          } else {
            s6 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e17);
            }
          }
          if (s6 !== peg$FAILED) {
            s7 = peg$parsews();
            peg$savedPos = s0;
            s0 = peg$f4(s4);
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsepolymeter() {
      var s0, s1, s2, s3, s4, s5, s6, s7, s8;
      s0 = peg$currPos;
      s1 = peg$parsews();
      if (input.charCodeAt(peg$currPos) === 123) {
        s2 = peg$c8;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e18);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        s4 = peg$parsepolymeter_stack();
        if (s4 !== peg$FAILED) {
          s5 = peg$parsews();
          if (input.charCodeAt(peg$currPos) === 125) {
            s6 = peg$c9;
            peg$currPos++;
          } else {
            s6 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e19);
            }
          }
          if (s6 !== peg$FAILED) {
            s7 = peg$parsepolymeter_steps();
            if (s7 === peg$FAILED) {
              s7 = null;
            }
            s8 = peg$parsews();
            peg$savedPos = s0;
            s0 = peg$f5(s4, s7);
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsepolymeter_steps() {
      var s0, s1, s2;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 37) {
        s1 = peg$c10;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e20);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parseslice();
        if (s2 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f6(s2);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseslow_sequence() {
      var s0, s1, s2, s3, s4, s5, s6, s7;
      s0 = peg$currPos;
      s1 = peg$parsews();
      if (input.charCodeAt(peg$currPos) === 60) {
        s2 = peg$c11;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e21);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        s4 = peg$parsepolymeter_stack();
        if (s4 !== peg$FAILED) {
          s5 = peg$parsews();
          if (input.charCodeAt(peg$currPos) === 62) {
            s6 = peg$c12;
            peg$currPos++;
          } else {
            s6 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e22);
            }
          }
          if (s6 !== peg$FAILED) {
            s7 = peg$parsews();
            peg$savedPos = s0;
            s0 = peg$f7(s4);
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseslice() {
      var s0;
      s0 = peg$parsestep();
      if (s0 === peg$FAILED) {
        s0 = peg$parsesub_cycle();
        if (s0 === peg$FAILED) {
          s0 = peg$parsepolymeter();
          if (s0 === peg$FAILED) {
            s0 = peg$parseslow_sequence();
          }
        }
      }
      return s0;
    }
    function peg$parseslice_op() {
      var s0;
      s0 = peg$parseop_weight();
      if (s0 === peg$FAILED) {
        s0 = peg$parseop_bjorklund();
        if (s0 === peg$FAILED) {
          s0 = peg$parseop_slow();
          if (s0 === peg$FAILED) {
            s0 = peg$parseop_fast();
            if (s0 === peg$FAILED) {
              s0 = peg$parseop_replicate();
              if (s0 === peg$FAILED) {
                s0 = peg$parseop_degrade();
                if (s0 === peg$FAILED) {
                  s0 = peg$parseop_tail();
                  if (s0 === peg$FAILED) {
                    s0 = peg$parseop_range();
                  }
                }
              }
            }
          }
        }
      }
      return s0;
    }
    function peg$parseop_weight() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsews();
      s2 = input.charAt(peg$currPos);
      if (peg$r7.test(s2)) {
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e23);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsenumber();
        if (s3 === peg$FAILED) {
          s3 = null;
        }
        peg$savedPos = s0;
        s0 = peg$f8(s3);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseop_replicate() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsews();
      if (input.charCodeAt(peg$currPos) === 33) {
        s2 = peg$c13;
        peg$currPos++;
      } else {
        s2 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e24);
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsenumber();
        if (s3 === peg$FAILED) {
          s3 = null;
        }
        peg$savedPos = s0;
        s0 = peg$f9(s3);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseop_bjorklund() {
      var s0, s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, s12, s13;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 40) {
        s1 = peg$c14;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e25);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsesequence();
        if (s3 !== peg$FAILED) {
          s4 = peg$parsews();
          s5 = peg$parsecomma();
          if (s5 === peg$FAILED) {
            s5 = null;
          }
          s6 = peg$parsews();
          s7 = peg$parsesequence();
          if (s7 === peg$FAILED) {
            s7 = null;
          }
          s8 = peg$parsews();
          s9 = peg$parsecomma();
          if (s9 === peg$FAILED) {
            s9 = null;
          }
          s10 = peg$parsews();
          s11 = peg$parsesequence();
          if (s11 === peg$FAILED) {
            s11 = null;
          }
          s12 = peg$parsews();
          if (input.charCodeAt(peg$currPos) === 41) {
            s13 = peg$c15;
            peg$currPos++;
          } else {
            s13 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e26);
            }
          }
          if (s13 !== peg$FAILED) {
            peg$savedPos = s0;
            s0 = peg$f10(s3, s7, s11);
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseop_slow() {
      var s0, s1, s2;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 47) {
        s1 = peg$c16;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e27);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parseslice();
        if (s2 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f11(s2);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseop_fast() {
      var s0, s1, s2;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 42) {
        s1 = peg$c17;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e28);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parseslice();
        if (s2 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f12(s2);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseop_degrade() {
      var s0, s1, s2;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 63) {
        s1 = peg$c18;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e29);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsenumber();
        if (s2 === peg$FAILED) {
          s2 = null;
        }
        peg$savedPos = s0;
        s0 = peg$f13(s2);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseop_tail() {
      var s0, s1, s2;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 58) {
        s1 = peg$c19;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e30);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parseslice();
        if (s2 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f14(s2);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseop_range() {
      var s0, s1, s2;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 2) === peg$c20) {
        s1 = peg$c20;
        peg$currPos += 2;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e31);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parseslice();
        if (s2 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f15(s2);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseslice_with_ops() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parseslice();
      if (s1 !== peg$FAILED) {
        s2 = [];
        s3 = peg$parseslice_op();
        while (s3 !== peg$FAILED) {
          s2.push(s3);
          s3 = peg$parseslice_op();
        }
        peg$savedPos = s0;
        s0 = peg$f16(s1, s2);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsesequence() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.charCodeAt(peg$currPos) === 94) {
        s1 = peg$c21;
        peg$currPos++;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e32);
        }
      }
      if (s1 === peg$FAILED) {
        s1 = null;
      }
      s2 = [];
      s3 = peg$parseslice_with_ops();
      if (s3 !== peg$FAILED) {
        while (s3 !== peg$FAILED) {
          s2.push(s3);
          s3 = peg$parseslice_with_ops();
        }
      } else {
        s2 = peg$FAILED;
      }
      if (s2 !== peg$FAILED) {
        peg$savedPos = s0;
        s0 = peg$f17(s1, s2);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsestack_tail() {
      var s0, s1, s2, s3, s4;
      s0 = peg$currPos;
      s1 = [];
      s2 = peg$currPos;
      s3 = peg$parsecomma();
      if (s3 !== peg$FAILED) {
        s4 = peg$parsesequence();
        if (s4 !== peg$FAILED) {
          s2 = s4;
        } else {
          peg$currPos = s2;
          s2 = peg$FAILED;
        }
      } else {
        peg$currPos = s2;
        s2 = peg$FAILED;
      }
      if (s2 !== peg$FAILED) {
        while (s2 !== peg$FAILED) {
          s1.push(s2);
          s2 = peg$currPos;
          s3 = peg$parsecomma();
          if (s3 !== peg$FAILED) {
            s4 = peg$parsesequence();
            if (s4 !== peg$FAILED) {
              s2 = s4;
            } else {
              peg$currPos = s2;
              s2 = peg$FAILED;
            }
          } else {
            peg$currPos = s2;
            s2 = peg$FAILED;
          }
        }
      } else {
        s1 = peg$FAILED;
      }
      if (s1 !== peg$FAILED) {
        peg$savedPos = s0;
        s1 = peg$f18(s1);
      }
      s0 = s1;
      return s0;
    }
    function peg$parsechoose_tail() {
      var s0, s1, s2, s3, s4;
      s0 = peg$currPos;
      s1 = [];
      s2 = peg$currPos;
      s3 = peg$parsepipe();
      if (s3 !== peg$FAILED) {
        s4 = peg$parsesequence();
        if (s4 !== peg$FAILED) {
          s2 = s4;
        } else {
          peg$currPos = s2;
          s2 = peg$FAILED;
        }
      } else {
        peg$currPos = s2;
        s2 = peg$FAILED;
      }
      if (s2 !== peg$FAILED) {
        while (s2 !== peg$FAILED) {
          s1.push(s2);
          s2 = peg$currPos;
          s3 = peg$parsepipe();
          if (s3 !== peg$FAILED) {
            s4 = peg$parsesequence();
            if (s4 !== peg$FAILED) {
              s2 = s4;
            } else {
              peg$currPos = s2;
              s2 = peg$FAILED;
            }
          } else {
            peg$currPos = s2;
            s2 = peg$FAILED;
          }
        }
      } else {
        s1 = peg$FAILED;
      }
      if (s1 !== peg$FAILED) {
        peg$savedPos = s0;
        s1 = peg$f19(s1);
      }
      s0 = s1;
      return s0;
    }
    function peg$parsedot_tail() {
      var s0, s1, s2, s3, s4;
      s0 = peg$currPos;
      s1 = [];
      s2 = peg$currPos;
      s3 = peg$parsedot();
      if (s3 !== peg$FAILED) {
        s4 = peg$parsesequence();
        if (s4 !== peg$FAILED) {
          s2 = s4;
        } else {
          peg$currPos = s2;
          s2 = peg$FAILED;
        }
      } else {
        peg$currPos = s2;
        s2 = peg$FAILED;
      }
      if (s2 !== peg$FAILED) {
        while (s2 !== peg$FAILED) {
          s1.push(s2);
          s2 = peg$currPos;
          s3 = peg$parsedot();
          if (s3 !== peg$FAILED) {
            s4 = peg$parsesequence();
            if (s4 !== peg$FAILED) {
              s2 = s4;
            } else {
              peg$currPos = s2;
              s2 = peg$FAILED;
            }
          } else {
            peg$currPos = s2;
            s2 = peg$FAILED;
          }
        }
      } else {
        s1 = peg$FAILED;
      }
      if (s1 !== peg$FAILED) {
        peg$savedPos = s0;
        s1 = peg$f20(s1);
      }
      s0 = s1;
      return s0;
    }
    function peg$parsestack_or_choose() {
      var s0, s1, s2;
      s0 = peg$currPos;
      s1 = peg$parsesequence();
      if (s1 !== peg$FAILED) {
        s2 = peg$parsestack_tail();
        if (s2 === peg$FAILED) {
          s2 = peg$parsechoose_tail();
          if (s2 === peg$FAILED) {
            s2 = peg$parsedot_tail();
          }
        }
        if (s2 === peg$FAILED) {
          s2 = null;
        }
        peg$savedPos = s0;
        s0 = peg$f21(s1, s2);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsepolymeter_stack() {
      var s0, s1, s2;
      s0 = peg$currPos;
      s1 = peg$parsesequence();
      if (s1 !== peg$FAILED) {
        s2 = peg$parsestack_tail();
        if (s2 === peg$FAILED) {
          s2 = null;
        }
        peg$savedPos = s0;
        s0 = peg$f22(s1, s2);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsemini() {
      var s0, s1, s2, s3, s4, s5, s6;
      s0 = peg$currPos;
      s1 = peg$parsews();
      s2 = peg$parsequote();
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        s4 = peg$parsestack_or_choose();
        if (s4 !== peg$FAILED) {
          s5 = peg$parsews();
          s6 = peg$parsequote();
          if (s6 !== peg$FAILED) {
            peg$savedPos = s0;
            s0 = peg$f23(s4);
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseoperator() {
      var s0;
      s0 = peg$parsescale();
      if (s0 === peg$FAILED) {
        s0 = peg$parseslow();
        if (s0 === peg$FAILED) {
          s0 = peg$parsefast();
          if (s0 === peg$FAILED) {
            s0 = peg$parsetarget();
            if (s0 === peg$FAILED) {
              s0 = peg$parsebjorklund();
              if (s0 === peg$FAILED) {
                s0 = peg$parsestruct();
                if (s0 === peg$FAILED) {
                  s0 = peg$parserotR();
                  if (s0 === peg$FAILED) {
                    s0 = peg$parserotL();
                  }
                }
              }
            }
          }
        }
      }
      return s0;
    }
    function peg$parsestruct() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 6) === peg$c22) {
        s1 = peg$c22;
        peg$currPos += 6;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e33);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsemini_or_operator();
        if (s3 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f24(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsetarget() {
      var s0, s1, s2, s3, s4, s5;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 6) === peg$c23) {
        s1 = peg$c23;
        peg$currPos += 6;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e34);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsequote();
        if (s3 !== peg$FAILED) {
          s4 = peg$parsestep();
          if (s4 !== peg$FAILED) {
            s5 = peg$parsequote();
            if (s5 !== peg$FAILED) {
              peg$savedPos = s0;
              s0 = peg$f25(s4);
            } else {
              peg$currPos = s0;
              s0 = peg$FAILED;
            }
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsebjorklund() {
      var s0, s1, s2, s3, s4, s5, s6, s7;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 6) === peg$c24) {
        s1 = peg$c24;
        peg$currPos += 6;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e35);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parseint();
        if (s3 !== peg$FAILED) {
          s4 = peg$parsews();
          s5 = peg$parseint();
          if (s5 !== peg$FAILED) {
            s6 = peg$parsews();
            s7 = peg$parseint();
            if (s7 === peg$FAILED) {
              s7 = null;
            }
            peg$savedPos = s0;
            s0 = peg$f26(s3, s5, s7);
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parseslow() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 4) === peg$c25) {
        s1 = peg$c25;
        peg$currPos += 4;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e36);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsenumber();
        if (s3 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f27(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parserotL() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 4) === peg$c26) {
        s1 = peg$c26;
        peg$currPos += 4;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e37);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsenumber();
        if (s3 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f28(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parserotR() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 4) === peg$c27) {
        s1 = peg$c27;
        peg$currPos += 4;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e38);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsenumber();
        if (s3 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f29(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsefast() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 4) === peg$c28) {
        s1 = peg$c28;
        peg$currPos += 4;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e39);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsenumber();
        if (s3 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f30(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsescale() {
      var s0, s1, s2, s3, s4, s5;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 5) === peg$c29) {
        s1 = peg$c29;
        peg$currPos += 5;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e40);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsequote();
        if (s3 !== peg$FAILED) {
          s4 = [];
          s5 = peg$parsestep_char();
          if (s5 !== peg$FAILED) {
            while (s5 !== peg$FAILED) {
              s4.push(s5);
              s5 = peg$parsestep_char();
            }
          } else {
            s4 = peg$FAILED;
          }
          if (s4 !== peg$FAILED) {
            s5 = peg$parsequote();
            if (s5 !== peg$FAILED) {
              peg$savedPos = s0;
              s0 = peg$f31(s4);
            } else {
              peg$currPos = s0;
              s0 = peg$FAILED;
            }
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsecomment() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 2) === peg$c30) {
        s1 = peg$c30;
        peg$currPos += 2;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e41);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = [];
        s3 = input.charAt(peg$currPos);
        if (peg$r8.test(s3)) {
          peg$currPos++;
        } else {
          s3 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e42);
          }
        }
        while (s3 !== peg$FAILED) {
          s2.push(s3);
          s3 = input.charAt(peg$currPos);
          if (peg$r8.test(s3)) {
            peg$currPos++;
          } else {
            s3 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e42);
            }
          }
        }
        s1 = [s1, s2];
        s0 = s1;
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsecat() {
      var s0, s1, s2, s3, s4, s5, s6, s7, s8, s9;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 3) === peg$c31) {
        s1 = peg$c31;
        peg$currPos += 3;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e43);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        if (input.charCodeAt(peg$currPos) === 91) {
          s3 = peg$c6;
          peg$currPos++;
        } else {
          s3 = peg$FAILED;
          if (peg$silentFails === 0) {
            peg$fail(peg$e16);
          }
        }
        if (s3 !== peg$FAILED) {
          s4 = peg$parsews();
          s5 = peg$parsemini_or_operator();
          if (s5 !== peg$FAILED) {
            s6 = [];
            s7 = peg$currPos;
            s8 = peg$parsecomma();
            if (s8 !== peg$FAILED) {
              s9 = peg$parsemini_or_operator();
              if (s9 !== peg$FAILED) {
                peg$savedPos = s7;
                s7 = peg$f32(s5, s9);
              } else {
                peg$currPos = s7;
                s7 = peg$FAILED;
              }
            } else {
              peg$currPos = s7;
              s7 = peg$FAILED;
            }
            while (s7 !== peg$FAILED) {
              s6.push(s7);
              s7 = peg$currPos;
              s8 = peg$parsecomma();
              if (s8 !== peg$FAILED) {
                s9 = peg$parsemini_or_operator();
                if (s9 !== peg$FAILED) {
                  peg$savedPos = s7;
                  s7 = peg$f32(s5, s9);
                } else {
                  peg$currPos = s7;
                  s7 = peg$FAILED;
                }
              } else {
                peg$currPos = s7;
                s7 = peg$FAILED;
              }
            }
            s7 = peg$parsews();
            if (input.charCodeAt(peg$currPos) === 93) {
              s8 = peg$c7;
              peg$currPos++;
            } else {
              s8 = peg$FAILED;
              if (peg$silentFails === 0) {
                peg$fail(peg$e17);
              }
            }
            if (s8 !== peg$FAILED) {
              peg$savedPos = s0;
              s0 = peg$f33(s5, s6);
            } else {
              peg$currPos = s0;
              s0 = peg$FAILED;
            }
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsemini_or_group() {
      var s0;
      s0 = peg$parsecat();
      if (s0 === peg$FAILED) {
        s0 = peg$parsemini();
      }
      return s0;
    }
    function peg$parsemini_or_operator() {
      var s0, s1, s2, s3, s4, s5;
      s0 = peg$currPos;
      s1 = peg$parsemini_or_group();
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = [];
        s4 = peg$parsecomment();
        while (s4 !== peg$FAILED) {
          s3.push(s4);
          s4 = peg$parsecomment();
        }
        peg$savedPos = s0;
        s0 = peg$f34(s1);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      if (s0 === peg$FAILED) {
        s0 = peg$currPos;
        s1 = peg$parseoperator();
        if (s1 !== peg$FAILED) {
          s2 = peg$parsews();
          if (input.charCodeAt(peg$currPos) === 36) {
            s3 = peg$c32;
            peg$currPos++;
          } else {
            s3 = peg$FAILED;
            if (peg$silentFails === 0) {
              peg$fail(peg$e44);
            }
          }
          if (s3 !== peg$FAILED) {
            s4 = peg$parsews();
            s5 = peg$parsemini_or_operator();
            if (s5 !== peg$FAILED) {
              peg$savedPos = s0;
              s0 = peg$f35(s1, s5);
            } else {
              peg$currPos = s0;
              s0 = peg$FAILED;
            }
          } else {
            peg$currPos = s0;
            s0 = peg$FAILED;
          }
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      }
      return s0;
    }
    function peg$parsesequ_or_operator_or_comment() {
      var s0, s1;
      s0 = peg$currPos;
      s1 = peg$parsemini_or_operator();
      if (s1 !== peg$FAILED) {
        peg$savedPos = s0;
        s1 = peg$f36(s1);
      }
      s0 = s1;
      if (s0 === peg$FAILED) {
        s0 = peg$parsecomment();
      }
      return s0;
    }
    function peg$parsemini_definition() {
      var s0;
      s0 = peg$parsesequ_or_operator_or_comment();
      return s0;
    }
    function peg$parsecommand() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      s1 = peg$parsews();
      s2 = peg$parsesetcps();
      if (s2 === peg$FAILED) {
        s2 = peg$parsesetbpm();
        if (s2 === peg$FAILED) {
          s2 = peg$parsehush();
        }
      }
      if (s2 !== peg$FAILED) {
        s3 = peg$parsews();
        peg$savedPos = s0;
        s0 = peg$f37(s2);
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsesetcps() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 6) === peg$c33) {
        s1 = peg$c33;
        peg$currPos += 6;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e45);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsenumber();
        if (s3 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f38(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsesetbpm() {
      var s0, s1, s2, s3;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 6) === peg$c34) {
        s1 = peg$c34;
        peg$currPos += 6;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e46);
        }
      }
      if (s1 !== peg$FAILED) {
        s2 = peg$parsews();
        s3 = peg$parsenumber();
        if (s3 !== peg$FAILED) {
          peg$savedPos = s0;
          s0 = peg$f39(s3);
        } else {
          peg$currPos = s0;
          s0 = peg$FAILED;
        }
      } else {
        peg$currPos = s0;
        s0 = peg$FAILED;
      }
      return s0;
    }
    function peg$parsehush() {
      var s0, s1;
      s0 = peg$currPos;
      if (input.substr(peg$currPos, 4) === peg$c35) {
        s1 = peg$c35;
        peg$currPos += 4;
      } else {
        s1 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e47);
        }
      }
      if (s1 !== peg$FAILED) {
        peg$savedPos = s0;
        s1 = peg$f40();
      }
      s0 = s1;
      return s0;
    }
    function peg$parsestatement() {
      var s0;
      s0 = peg$parsemini_definition();
      if (s0 === peg$FAILED) {
        s0 = peg$parsecommand();
      }
      return s0;
    }
    function peg$parseunicode_letter() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r9.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e48);
        }
      }
      return s0;
    }
    function peg$parseLl() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r10.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e49);
        }
      }
      return s0;
    }
    function peg$parseLm() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r11.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e50);
        }
      }
      return s0;
    }
    function peg$parseLo() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r12.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e51);
        }
      }
      return s0;
    }
    function peg$parseLt() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r13.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e52);
        }
      }
      return s0;
    }
    function peg$parseLu() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r14.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e53);
        }
      }
      return s0;
    }
    function peg$parseNl() {
      var s0;
      s0 = input.charAt(peg$currPos);
      if (peg$r15.test(s0)) {
        peg$currPos++;
      } else {
        s0 = peg$FAILED;
        if (peg$silentFails === 0) {
          peg$fail(peg$e54);
        }
      }
      return s0;
    }

    class AtomStub {
      constructor(source) {
        this.type_ = "atom";
        this.source_ = source;
        this.location_ = location();
      }
    }

    class PatternStub {
      constructor(source, alignment, seed, _steps) {
        this.type_ = "pattern";
        this.arguments_ = { alignment, _steps };
        if (seed !== undefined) {
          this.arguments_.seed = seed;
        }
        this.source_ = source;
      }
    }

    class OperatorStub {
      constructor(name, args, source) {
        this.type_ = name;
        this.arguments_ = args;
        this.source_ = source;
      }
    }

    class ElementStub {
      constructor(source, options) {
        this.type_ = "element";
        this.source_ = source;
        this.options_ = options;
        this.location_ = location();
      }
    }

    class CommandStub {
      constructor(name, options) {
        this.type_ = "command";
        this.name_ = name;
        this.options_ = options;
      }
    }
    var seed = 0;
    peg$result = peg$startRuleFunction();
    if (options.peg$library) {
      return {
        peg$result,
        peg$currPos,
        peg$FAILED,
        peg$maxFailExpected,
        peg$maxFailPos
      };
    }
    if (peg$result !== peg$FAILED && peg$currPos === input.length) {
      return peg$result;
    } else {
      if (peg$result !== peg$FAILED && peg$currPos < input.length) {
        peg$fail(peg$endExpectation());
      }
      throw peg$buildStructuredError(peg$maxFailExpected, peg$maxFailPos < input.length ? input.charAt(peg$maxFailPos) : null, peg$maxFailPos < input.length ? peg$computeLocation(peg$maxFailPos, peg$maxFailPos + 1) : peg$computeLocation(peg$maxFailPos, peg$maxFailPos));
    }
  }
  var peg$allowedStartRules = [
    "start"
  ];

  // vendor/strudel/mini/mini.mjs
  var randOffset = 0.0003;
  var applyOptions = (parent, enter) => (pat, i) => {
    const ast = parent.source_[i];
    const options = ast.options_;
    const ops = options?.ops;
    const steps_source = pat.__steps_source;
    if (ops) {
      for (const op of ops) {
        switch (op.type_) {
          case "stretch": {
            const legalTypes = ["fast", "slow"];
            const { type, amount } = op.arguments_;
            if (!legalTypes.includes(type)) {
              throw new Error(`mini: stretch: type must be one of ${legalTypes.join("|")} but got ${type}`);
            }
            pat = reify(pat)[type](enter(amount));
            break;
          }
          case "replicate": {
            const { amount } = op.arguments_;
            pat = reify(pat);
            pat = pat._repeatCycles(amount)._fast(amount);
            break;
          }
          case "bjorklund": {
            if (op.arguments_.step) {
              if (op.arguments_.rotation) {
                pat = pat.euclidRot(enter(op.arguments_.pulse), enter(op.arguments_.step), enter(op.arguments_.rotation));
              } else {
                pat = pat.euclid(enter(op.arguments_.pulse), enter(op.arguments_.step));
              }
            } else {
              pat = pat.seg(enter(op.arguments_.pulse));
            }
            break;
          }
          case "degradeBy": {
            pat = reify(pat)._degradeByWith(rand.early(randOffset * op.arguments_.seed), op.arguments_.amount ?? 0.5);
            break;
          }
          case "tail": {
            const friend = enter(op.arguments_.element);
            pat = pat.fmap((a) => (b) => Array.isArray(a) ? [...a, b] : [a, b]).appLeft(friend);
            break;
          }
          case "range": {
            const friend = enter(op.arguments_.element);
            pat = reify(pat);
            const arrayRange = (start, stop, step = 1) => Array.from({ length: Math.abs(stop - start) / step + 1 }, (value, index) => start < stop ? start + index * step : start - index * step);
            let range = (apat, bpat) => apat.squeezeBind((a) => bpat.bind((b) => fastcat(...arrayRange(a, b))));
            pat = range(pat, friend);
            break;
          }
          default: {
            console.warn(`operator "${op.type_}" not implemented`);
          }
        }
      }
    }
    pat.__steps_source = pat.__steps_source || steps_source;
    return pat;
  };
  function patternifyAST(ast, code, onEnter, offset = 0) {
    onEnter?.(ast);
    const enter = (node) => patternifyAST(node, code, onEnter, offset);
    switch (ast.type_) {
      case "pattern": {
        const children = ast.source_.map((child) => enter(child)).map(applyOptions(ast, enter));
        const alignment = ast.arguments_.alignment;
        const with_steps = children.filter((child) => child.__steps_source);
        let pat;
        switch (alignment) {
          case "stack": {
            pat = stack(...children);
            if (with_steps.length) {
              pat._steps = lcm(...with_steps.map((x) => fraction_default(x._steps)));
            }
            break;
          }
          case "polymeter_slowcat": {
            pat = stack(...children.map((child) => child._slow(child.__weight)));
            if (with_steps.length) {
              pat._steps = lcm(...with_steps.map((x) => fraction_default(x._steps)));
            }
            break;
          }
          case "polymeter": {
            const stepsPerCycle = ast.arguments_.stepsPerCycle ? enter(ast.arguments_.stepsPerCycle).fmap((x) => fraction_default(x)) : pure(fraction_default(children.length > 0 ? children[0].__weight : 1));
            const aligned = children.map((child) => child.fast(stepsPerCycle.fmap((x) => x.div(child.__weight))));
            pat = stack(...aligned);
            break;
          }
          case "rand": {
            pat = chooseInWith(rand.early(randOffset * ast.arguments_.seed).segment(1), children);
            if (with_steps.length) {
              pat._steps = lcm(...with_steps.map((x) => fraction_default(x._steps)));
            }
            break;
          }
          case "feet": {
            pat = fastcat(...children);
            break;
          }
          default: {
            const weightedChildren = ast.source_.some((child) => !!child.options_?.weight);
            if (weightedChildren) {
              const weightSum = ast.source_.reduce((sum, child) => sum.add(child.options_?.weight || fraction_default(1)), fraction_default(0));
              pat = timeCat(...ast.source_.map((child, i) => [child.options_?.weight || fraction_default(1), children[i]]));
              pat.__weight = weightSum;
              pat._steps = weightSum;
              if (with_steps.length) {
                pat._steps = pat._steps.mul(lcm(...with_steps.map((x) => fraction_default(x._steps))));
              }
            } else {
              pat = sequence(...children);
              pat._steps = children.length;
            }
            if (ast.arguments_._steps) {
              pat.__steps_source = true;
            }
          }
        }
        if (with_steps.length) {
          pat.__steps_source = true;
        }
        return pat;
      }
      case "element": {
        return enter(ast.source_);
      }
      case "atom": {
        if (ast.source_ === "~" || ast.source_ === "-") {
          return silence;
        }
        if (!ast.location_) {
          console.warn("no location for", ast);
          return ast.source_;
        }
        const value = !isNaN(Number(ast.source_)) ? Number(ast.source_) : ast.source_;
        if (offset === -1) {
          return pure(value);
        }
        const [from, to] = getLeafLocation(code, ast, offset);
        return pure(value).withLoc(from, to);
      }
      case "stretch":
        return enter(ast.source_).slow(enter(ast.arguments_.amount));
      default:
        console.warn(`node type "${ast.type_}" not implemented -> returning silence`);
        return silence;
    }
  }
  var getLeafLocation = (code, leaf, globalOffset = 0) => {
    const { start, end } = leaf.location_;
    const actual = code?.split("").slice(start.offset, end.offset).join("");
    const [offsetStart = 0, offsetEnd = 0] = actual ? actual.split(leaf.source_).map((p) => p.split("").filter((c) => c === " ").length) : [];
    return [start.offset + offsetStart + globalOffset, end.offset - offsetEnd + globalOffset];
  };
  var mini2ast = (code, start = 0, userCode = code) => {
    try {
      return peg$parse(code);
    } catch (error) {
      const region = [error.location.start.offset + start, error.location.end.offset + start];
      const line = userCode.slice(0, region[0]).split(`
`).length;
      throw new Error(`[mini] parse error at line ${line}: ${error.message}`);
    }
  };
  var getLeaves = (code, start, userCode) => {
    const ast = mini2ast(code, start, userCode);
    let leaves = [];
    patternifyAST(ast, code, (node) => {
      if (node.type_ === "atom") {
        leaves.push(node);
      }
    }, -1);
    return leaves;
  };
  var getLeafLocations = (code, start = 0, userCode) => {
    return getLeaves(code, start, userCode).map((l) => getLeafLocation(code, l, start));
  };
  var mini = (...strings) => {
    const pats = strings.map((str) => {
      const code = `"${str}"`;
      const ast = mini2ast(code);
      return patternifyAST(ast, code);
    });
    return sequence(...pats);
  };
  var m = (str, offset) => {
    const code = `"${str}"`;
    const ast = mini2ast(code);
    return patternifyAST(ast, code, null, offset);
  };
  var h = (string) => {
    const ast = mini2ast(string);
    return patternifyAST(ast, string);
  };
  function minify(thing) {
    if (typeof thing === "string") {
      return mini(thing);
    }
    return reify(thing);
  }
  function miniAllStrings() {
    setStringParser(mini);
  }
  // vendor/strudel/controls.mjs
  function createParam(names) {
    let isMulti = Array.isArray(names);
    names = !isMulti ? [names] : names;
    const name = names[0];
    const withVal = (xs) => {
      let bag;
      if (typeof xs === "object" && xs.value !== undefined) {
        bag = { ...xs };
        xs = xs.value;
        delete bag.value;
      }
      if (isMulti && Array.isArray(xs)) {
        const result = bag || {};
        xs.forEach((x, i2) => {
          if (i2 < names.length) {
            result[names[i2]] = x;
          }
        });
        return result;
      } else if (bag) {
        bag[name] = xs;
        return bag;
      } else {
        return { [name]: xs };
      }
    };
    const func = function(value, pat) {
      if (!pat) {
        return reify(value).withValue(withVal);
      }
      if (typeof value === "undefined") {
        return pat.fmap(withVal);
      }
      return pat.set(reify(value).withValue(withVal));
    };
    Pattern.prototype[name] = function(value) {
      return func(value, this);
    };
    return func;
  }
  var controlAlias = new Map;
  function isControlName(name) {
    return controlAlias.has(name);
  }
  function registerControl(names, ...aliases) {
    const name = Array.isArray(names) ? names[0] : names;
    let bag = {};
    bag[name] = createParam(names);
    controlAlias.set(name, name);
    aliases.forEach((alias) => {
      bag[alias] = bag[name];
      controlAlias.set(alias, name);
      Pattern.prototype[alias] = Pattern.prototype[name];
    });
    return bag;
  }
  var sdbus = register("sdbus", function(busid, control_name, busval, pat) {
    return pat[control_name]("c" + busid).withValue((val2) => {
      const newval = { ...val2 };
      newval["^" + control_name] = [busid, busval];
      return newval;
    });
  });
  function registerMultiControl(names, maxControls, ...aliases) {
    names = Array.isArray(names) ? names : [names];
    let bag = {};
    for (let i2 = 1;i2 <= maxControls; i2++) {
      let theseAliases = [...aliases];
      let theseNames = [...names];
      if (i2 === 1) {
        const aliases1 = theseAliases.map((a) => `${a}1`);
        const names1 = [`${theseNames[0]}1`];
        theseAliases = theseAliases.concat(aliases1).concat(names1);
      } else {
        theseAliases = theseAliases.map((a) => `${a}${i2}`);
        theseNames = theseNames.map((n2) => `${n2}${i2}`);
      }
      const subBag = registerControl(theseNames, ...theseAliases);
      bag = { ...bag, ...subBag };
    }
    return bag;
  }
  var { s, sound } = registerControl(["s", "n", "gain"], "sound");
  var { wt, wavetablePosition } = registerControl("wt", "wavetablePosition");
  var { wtenv } = registerControl("wtenv");
  var { wtattack, wtatt } = registerControl("wtattack", "wtatt");
  var { wtdecay, wtdec } = registerControl("wtdecay", "wtdec");
  var { wtsustain, wtsus } = registerControl("wtsustain", "wtsus");
  var { wtrelease, wtrel } = registerControl("wtrelease", "wtrel");
  var { wtrate } = registerControl("wtrate");
  var { wtsync } = registerControl("wtsync");
  var { wtdepth } = registerControl("wtdepth");
  var { wtshape } = registerControl("wtshape");
  var { wtdc } = registerControl("wtdc");
  var { wtskew } = registerControl("wtskew");
  var { warp, wavetableWarp } = registerControl("warp", "wavetableWarp");
  var { warpattack, warpatt } = registerControl("warpattack", "warpatt");
  var { warpdecay, warpdec } = registerControl("warpdecay", "warpdec");
  var { warpsustain, warpsus } = registerControl("warpsustain", "warpsus");
  var { warprelease, warprel } = registerControl("warprelease", "warprel");
  var { warprate } = registerControl("warprate");
  var { warpdepth } = registerControl("warpdepth");
  var { warpshape } = registerControl("warpshape");
  var { warpdc } = registerControl("warpdc");
  var { warpskew } = registerControl("warpskew");
  var { warpmode, wavetableWarpMode } = registerControl("warpmode", "wavetableWarpMode");
  var { wtphaserand, wavetablePhaseRand } = registerControl("wtphaserand", "wavetablePhaseRand");
  var { warpenv } = registerControl("warpenv");
  var { warpsync } = registerControl("warpsync");
  var { source, src } = registerControl("source", "src");
  var { n } = registerControl("n");
  var { i } = registerControl("i");
  var { note } = registerControl(["note", "n"]);
  var { accelerate } = registerControl("accelerate");
  var { velocity, vel } = registerControl("velocity", "vel");
  var { gain } = registerControl("gain");
  var { postgain } = registerControl("postgain");
  var { amp } = registerControl("amp");
  var { fmh, fmh1, fmh2, fmh3, fmh4, fmh5, fmh6, fmh7, fmh8 } = registerMultiControl(["fmh", "fmi"], 8, "fmh");
  var { fmi, fmi1, fmi2, fmi3, fmi4, fmi5, fmi6, fmi7, fmi8, fm, fm1, fm2, fm3, fm4, fm5, fm6, fm7, fm8 } = registerMultiControl(["fmi", "fmh"], 8, "fm");
  var { fmenv, fmenv1, fmenv2, fmenv3, fmenv4, fmenv5, fmenv6, fmenv7, fmenv8, fme } = registerMultiControl("fmenv", 8, "fme");
  var {
    fmattack,
    fmattack1,
    fmattack2,
    fmattack3,
    fmattack4,
    fmattack5,
    fmattack6,
    fmattack7,
    fmattack8,
    fmatt,
    fmatt1,
    fmatt2,
    fmatt3,
    fmatt4,
    fmatt5,
    fmatt6,
    fmatt7,
    fmatt8
  } = registerMultiControl("fmattack", 8, "fmatt");
  var { fmwave, fmwave1, fmwave2, fmwave3, fmwave4, fmwave5, fmwave6, fmwave7, fmwave8 } = registerMultiControl("fmwave", 8);
  var {
    fmdecay,
    fmdecay1,
    fmdecay2,
    fmdecay3,
    fmdecay4,
    fmdecay5,
    fmdecay6,
    fmdecay7,
    fmdecay8,
    fmdec,
    fmdec1,
    fmdec2,
    fmdec3,
    fmdec4,
    fmdec5,
    fmdec6,
    fmdec7,
    fmdec8
  } = registerMultiControl("fmdecay", 8, "fmdec");
  var {
    fmsustain,
    fmsustain1,
    fmsustain2,
    fmsustain3,
    fmsustain4,
    fmsustain5,
    fmsustain6,
    fmsustain7,
    fmsustain8,
    fmsus,
    fmsus1,
    fmsus2,
    fmsus3,
    fmsus4,
    fmsus5,
    fmsus6,
    fmsus7,
    fmsus8
  } = registerMultiControl("fmsustain", 8, "fmsus");
  var {
    fmrelease,
    fmrelease1,
    fmrelease2,
    fmrelease3,
    fmrelease4,
    fmrelease5,
    fmrelease6,
    fmrelease7,
    fmrelease8,
    fmrel,
    fmrel1,
    fmrel2,
    fmrel3,
    fmrel4,
    fmrel5,
    fmrel6,
    fmrel7,
    fmrel8
  } = registerMultiControl("fmrelease", 8, "fmrel");
  for (let i2 = 0;i2 <= 8; i2++) {
    for (let j = 0;j <= 8; j++) {
      registerControl(`fmi${i2}${j}`, `fm${i2}${j}`);
    }
  }
  var { bank } = registerControl("bank");
  var { chorus } = registerControl("chorus");
  var { analyze } = registerControl("analyze");
  var { fft } = registerControl("fft");
  var { attack, att } = registerControl("attack", "att");
  var { decay, dec } = registerControl("decay", "dec");
  var { sustain, sus } = registerControl("sustain", "sus");
  var { release, rel } = registerControl("release", "rel");
  var { hold } = registerControl("hold");
  var { bandf, bpf, bp } = registerControl(["bandf", "bandq", "bpenv"], "bpf", "bp");
  var { bandq, bpq } = registerControl("bandq", "bpq");
  var { begin } = registerControl("begin");
  var { end } = registerControl("end");
  var { loop } = registerControl("loop");
  var { loopBegin, loopb } = registerControl("loopBegin", "loopb");
  var { loopEnd, loope } = registerControl("loopEnd", "loope");
  var { crush } = registerControl("crush");
  var { coarse } = registerControl("coarse");
  var { tremolo, trem } = registerControl(["tremolo", "tremolodepth", "tremoloskew", "tremolophase"], "trem");
  var { tremolosync } = registerControl(["tremolosync", "tremolodepth", "tremoloskew", "tremolophase"], "tremsync");
  var { tremolodepth } = registerControl("tremolodepth", "tremdepth");
  var { tremoloskew } = registerControl("tremoloskew", "tremskew");
  var { tremolophase } = registerControl("tremolophase", "tremphase");
  var { tremoloshape } = registerControl("tremoloshape", "tremshape");
  var { drive } = registerControl("drive");
  var { duck } = registerControl("duckorbit", "duck");
  var { duckdepth } = registerControl("duckdepth");
  var { duckonset } = registerControl("duckonset", "duckons");
  var { duckattack } = registerControl("duckattack", "duckatt", "datt");
  var { byteBeatExpression, bbexpr } = registerControl("byteBeatExpression", "bbexpr", "bb");
  var { byteBeatStartTime, bbst } = registerControl("byteBeatStartTime", "bbst");
  var { channels, ch } = registerControl("channels", "ch");
  var { pw } = registerControl(["pw", "pwrate", "pwsweep"]);
  var { pwrate } = registerControl("pwrate", "pwr");
  var { pwsweep } = registerControl("pwsweep", "pws");
  var { phaserrate, ph, phaser } = registerControl(["phaserrate", "phaserdepth", "phasercenter", "phasersweep"], "ph", "phaser");
  var { phasersweep, phs } = registerControl("phasersweep", "phs");
  var { phasercenter, phc } = registerControl("phasercenter", "phc");
  var { phaserdepth, phd, phasdp } = registerControl("phaserdepth", "phd", "phasdp");
  var { channel } = registerControl("channel");
  var { cut } = registerControl("cut");
  var { scut, stackcut } = registerControl("scut", "stackCut");
  var { cutoff, ctf, lpf, lp } = registerControl(["cutoff", "resonance", "lpenv"], "ctf", "lpf", "lp");
  var { lpenv, lpe } = registerControl("lpenv", "lpe");
  var { hpenv, hpe } = registerControl("hpenv", "hpe");
  var { bpenv, bpe } = registerControl("bpenv", "bpe");
  var { lpattack, lpa } = registerControl("lpattack", "lpa");
  var { hpattack, hpa } = registerControl("hpattack", "hpa");
  var { bpattack, bpa } = registerControl("bpattack", "bpa");
  var { lpdecay, lpd } = registerControl("lpdecay", "lpd");
  var { hpdecay, hpd } = registerControl("hpdecay", "hpd");
  var { bpdecay, bpd } = registerControl("bpdecay", "bpd");
  var { lpsustain, lps } = registerControl("lpsustain", "lps");
  var { hpsustain, hps } = registerControl("hpsustain", "hps");
  var { bpsustain, bps } = registerControl("bpsustain", "bps");
  var { lprelease, lpr } = registerControl("lprelease", "lpr");
  var { hprelease, hpr } = registerControl("hprelease", "hpr");
  var { bprelease, bpr } = registerControl("bprelease", "bpr");
  var { ftype } = registerControl("ftype");
  var { fanchor } = registerControl("fanchor");
  var { lprate } = registerControl("lprate");
  var { lpsync } = registerControl("lpsync");
  var { lpdepth } = registerControl("lpdepth");
  var { lpdepthfrequency, lpdepthfreq } = registerControl("lpdepthfrequency", "lpdepthfreq");
  var { lpshape } = registerControl("lpshape");
  var { lpdc } = registerControl("lpdc");
  var { lpskew } = registerControl("lpskew");
  var { bprate } = registerControl("bprate");
  var { bpsync } = registerControl("bpsync");
  var { bpdepth } = registerControl("bpdepth");
  var { bpdepthfrequency, bpdepthfreq } = registerControl("bpdepthfrequency", "bpdepthfreq");
  var { bpshape } = registerControl("bpshape");
  var { bpdc } = registerControl("bpdc");
  var { bpskew } = registerControl("bpskew");
  var { hprate } = registerControl("hprate");
  var { hpsync } = registerControl("hpsync");
  var { hpdepth } = registerControl("hpdepth");
  var { hpdepthfrequency, hpdepthfreq } = registerControl("hpdepthfrequency", "hpdepthfreq");
  var { hpshape } = registerControl("hpshape");
  var { hpdc } = registerControl("hpdc");
  var { hpskew } = registerControl("hpskew");
  var { vib, vibrato, v } = registerControl(["vib", "vibmod"], "vibrato", "v");
  var { noise } = registerControl("noise");
  var { vibmod, vmod } = registerControl(["vibmod", "vib"], "vmod");
  var { hcutoff, hpf, hp } = registerControl(["hcutoff", "hresonance", "hpenv"], "hpf", "hp");
  var { hresonance, hpq } = registerControl("hresonance", "hpq");
  var { resonance, lpq } = registerControl("resonance", "lpq");
  var { djf } = registerControl("djf");
  var { delay } = registerControl(["delay", "delaytime", "delayfeedback"]);
  var { delayfeedback, delayfb, dfb } = registerControl("delayfeedback", "delayfb", "dfb");
  var { delaytime, delayt, dt } = registerControl("delaytime", "delayt", "dt");
  var { delaysync } = registerControl("delaysync", "delays", "ds");
  var { lock } = registerControl("lock");
  var { detune, det } = registerControl("detune", "det");
  var { unison } = registerControl("unison");
  var { spread } = registerControl("spread");
  var { dry } = registerControl("dry");
  var { fadeTime, fadeOutTime } = registerControl("fadeTime", "fadeOutTime");
  var { fadeInTime } = registerControl("fadeInTime");
  var { freq } = registerControl("freq");
  var { pattack, patt } = registerControl("pattack", "patt");
  var { pdecay, pdec } = registerControl("pdecay", "pdec");
  var { psustain, psus } = registerControl("psustain", "psus");
  var { prelease, prel } = registerControl("prelease", "prel");
  var { penv } = registerControl("penv");
  var { pcurve } = registerControl("pcurve");
  var { panchor } = registerControl("panchor");
  var { gate, gat } = registerControl("gate", "gat");
  var { leslie } = registerControl("leslie");
  var { lrate } = registerControl("lrate");
  var { lsize } = registerControl("lsize");
  var { activeLabel } = registerControl("activeLabel");
  var { label } = registerControl(["label", "activeLabel"]);
  var { degree } = registerControl("degree");
  var { mtranspose } = registerControl("mtranspose");
  var { ctranspose } = registerControl("ctranspose");
  var { harmonic } = registerControl("harmonic");
  var { stepsPerOctave } = registerControl("stepsPerOctave");
  var { octaveR } = registerControl("octaveR");
  var { nudge } = registerControl("nudge");
  var { octave, oct } = registerControl("octave", "oct");
  var { orbit } = registerControl("orbit", "o");
  var { bus } = registerControl("bus");
  var { busgain, bgain } = registerControl("busgain", "bgain");
  var { overgain } = registerControl("overgain");
  var { overshape } = registerControl("overshape");
  var { pan } = registerControl("pan");
  var { panspan } = registerControl("panspan");
  var { pansplay } = registerControl("pansplay");
  var { panwidth } = registerControl("panwidth");
  var { panorient } = registerControl("panorient");
  var { slide } = registerControl("slide");
  var { semitone } = registerControl("semitone");
  var { voice } = registerControl("voice");
  var { chord } = registerControl("chord");
  var { dictionary, dict } = registerControl("dictionary", "dict");
  var { anchor } = registerControl("anchor");
  var { offset } = registerControl("offset");
  var { octaves } = registerControl("octaves");
  var { mode } = registerControl(["mode", "anchor"]);
  var { room } = registerControl(["room", "size"]);
  var { roomlp, rlp } = registerControl("roomlp", "rlp");
  var { roomdim, rdim } = registerControl("roomdim", "rdim");
  var { roomfade, rfade } = registerControl("roomfade", "rfade");
  var { ir, iresponse } = registerControl(["ir", "i"], "iresponse");
  var { irspeed } = registerControl("irspeed");
  var { irbegin } = registerControl("irbegin");
  var { roomsize, size, sz, rsize } = registerControl("roomsize", "size", "sz", "rsize");
  var { shape } = registerControl(["shape", "shapevol"]);
  var { distort, dist } = registerControl(["distort", "distortvol", "distorttype"], "dist");
  var { distortvol } = registerControl("distortvol", "distvol");
  var { distorttype } = registerControl("distorttype", "disttype");
  var { compressor } = registerControl([
    "compressor",
    "compressorRatio",
    "compressorKnee",
    "compressorAttack",
    "compressorRelease"
  ]);
  var { compressorKnee } = registerControl("compressorKnee");
  var { compressorRatio } = registerControl("compressorRatio");
  var { compressorAttack } = registerControl("compressorAttack");
  var { compressorRelease } = registerControl("compressorRelease");
  var { speed } = registerControl("speed");
  var { stretch } = registerControl("stretch");
  var { unit } = registerControl("unit");
  var { squiz } = registerControl("squiz");
  var { vowel } = registerControl("vowel");
  var { waveloss } = registerControl("waveloss");
  var { density } = registerControl("density");
  var { expression } = registerControl("expression");
  var { sustainpedal } = registerControl("sustainpedal");
  var { fshift } = registerControl("fshift");
  var { fshiftnote } = registerControl("fshiftnote");
  var { fshiftphase } = registerControl("fshiftphase");
  var { triode } = registerControl("triode");
  var { krush } = registerControl("krush");
  var { kcutoff } = registerControl("kcutoff");
  var { octer } = registerControl("octer");
  var { octersub } = registerControl("octersub");
  var { octersubsub } = registerControl("octersubsub");
  var { ring } = registerControl("ring");
  var { ringf } = registerControl("ringf");
  var { ringdf } = registerControl("ringdf");
  var { freeze } = registerControl("freeze");
  var { xsdelay } = registerControl("xsdelay");
  var { tsdelay } = registerControl("tsdelay");
  var { real } = registerControl("real");
  var { imag } = registerControl("imag");
  var { enhance } = registerControl("enhance");
  var { comb } = registerControl("comb");
  var { smear } = registerControl("smear");
  var { scram } = registerControl("scram");
  var { binshift } = registerControl("binshift");
  var { hbrick } = registerControl("hbrick");
  var { lbrick } = registerControl("lbrick");
  var { frameRate } = registerControl("frameRate");
  var { frames } = registerControl("frames");
  var { hours } = registerControl("hours");
  var { minutes } = registerControl("minutes");
  var { seconds } = registerControl("seconds");
  var { songPtr } = registerControl("songPtr");
  var { uid } = registerControl("uid");
  var { val } = registerControl("val");
  var { cps } = registerControl("cps");
  var { clip, legato } = registerControl("clip", "legato");
  var { duration, dur } = registerControl("duration", "dur");
  var { zrand } = registerControl("zrand");
  var { curve } = registerControl("curve");
  var { deltaSlide } = registerControl("deltaSlide");
  var { pitchJump } = registerControl("pitchJump");
  var { pitchJumpTime } = registerControl("pitchJumpTime");
  var { znoise } = registerControl("znoise");
  var { zmod } = registerControl("zmod");
  var { zcrush } = registerControl("zcrush");
  var { zdelay } = registerControl("zdelay");
  var { zzfx } = registerControl("zzfx");
  var { color, colour } = registerControl(["color", "colour"]);
  var createParams = (...names) => names.reduce((acc, name) => Object.assign(acc, { [name]: createParam(name) }), {});
  var adsr = register("adsr", (adsr2, pat) => {
    adsr2 = !Array.isArray(adsr2) ? [adsr2] : adsr2;
    const [attack2, decay2, sustain2, release2] = adsr2;
    return pat.set({ attack: attack2, decay: decay2, sustain: sustain2, release: release2 });
  });
  var ad = register("ad", (t, pat) => {
    t = !Array.isArray(t) ? [t] : t;
    const [attack2, decay2 = attack2] = t;
    return pat.attack(attack2).decay(decay2);
  });
  var ds = register("ds", (t, pat) => {
    t = !Array.isArray(t) ? [t] : t;
    const [decay2, sustain2 = 0] = t;
    return pat.set({ decay: decay2, sustain: sustain2 });
  });
  var ar = register("ar", (t, pat) => {
    t = !Array.isArray(t) ? [t] : t;
    const [attack2, release2 = attack2] = t;
    return pat.set({ attack: attack2, release: release2 });
  });
  var { midichan } = registerControl("midichan");
  var { midimap } = registerControl("midimap");
  var { midiport } = registerControl("midiport");
  var { midicmd } = registerControl("midicmd");
  var control = register("control", (args, pat) => {
    if (!Array.isArray(args)) {
      throw new Error("control expects an array of [ccn, ccv]");
    }
    const [_ccn, _ccv] = args;
    return pat.ccn(_ccn).ccv(_ccv);
  });
  var { ccn } = registerControl("ccn");
  var { ccv } = registerControl("ccv");
  var { ctlNum } = registerControl("ctlNum");
  var { nrpnn } = registerControl("nrpnn");
  var { nrpv } = registerControl("nrpv");
  var { progNum } = registerControl("progNum");
  var sysex = register("sysex", (args, pat) => {
    if (!Array.isArray(args)) {
      throw new Error("sysex expects an array of [id, data]");
    }
    const [id, data] = args;
    return pat.sysexid(id).sysexdata(data);
  });
  var { sysexid } = registerControl("sysexid");
  var { sysexdata } = registerControl("sysexdata");
  var { midibend } = registerControl("midibend");
  var { miditouch } = registerControl("miditouch");
  var { polyTouch } = registerControl("polyTouch");
  var { oschost } = registerControl("oschost");
  var { oscport } = registerControl("oscport");
  var getControlName = (alias) => {
    if (controlAlias.has(alias)) {
      return controlAlias.get(alias);
    }
    return alias;
  };
  var as = register("as", (mapping, pat) => {
    mapping = Array.isArray(mapping) ? mapping : [mapping];
    return pat.fmap((v2) => {
      v2 = Array.isArray(v2) ? v2 : [v2];
      const entries = [];
      for (let i2 = 0;i2 < mapping.length; ++i2) {
        if (v2[i2] !== undefined) {
          entries.push([getControlName(mapping[i2]), v2[i2]]);
        }
      }
      return Object.fromEntries(entries);
    });
  });
  var scrub = register("scrub", (beginPat, pat) => {
    return beginPat.outerBind((v2) => {
      if (!Array.isArray(v2)) {
        v2 = [v2];
      }
      const [beginVal, speedMultiplier = 1] = v2;
      return pat.begin(beginVal).mul(speed(speedMultiplier)).clip(1);
    });
  }, { patternify: false });
  var subControlAliases = new Map;
  var registerSubControl = (control2, subControl, ...aliases) => {
    const aliasMap = subControlAliases.get(control2) ?? new Map;
    const allKeys = new Set([subControl, ...aliases]);
    for (const alias of allKeys) {
      aliasMap.set(String(alias).toLowerCase(), subControl);
    }
    subControlAliases.set(control2, aliasMap);
  };
  var registerSubControls = (control2, subControlAliases = []) => {
    for (const [subControl, ...aliases] of subControlAliases) {
      registerSubControl(control2, subControl, ...aliases);
    }
  };
  var getMainSubcontrolName = (control2, subKey) => {
    const aliasMap = subControlAliases.get(control2);
    if (!aliasMap)
      return subKey;
    return aliasMap.get(String(subKey).toLowerCase()) ?? subKey;
  };
  registerSubControls("lfo", [
    ["control", "c"],
    ["subControl", "sc"],
    ["rate", "r"],
    ["depth", "dep", "dr"],
    ["depthabs", "da"],
    ["dcoffset", "dc"],
    ["shape", "sh"],
    ["skew", "sk"],
    ["curve", "cu"],
    ["sync", "s"],
    ["retrig", "rt"],
    ["fxi"]
  ]);
  registerSubControls("env", [
    ["control", "c"],
    ["subControl", "sc"],
    ["attack", "att", "a"],
    ["decay", "dec", "d"],
    ["sustain", "sus", "s"],
    ["release", "rel", "r"],
    ["depth", "dep", "dr"],
    ["depthabs", "da"],
    ["acurve", "ac"],
    ["dcurve", "dc"],
    ["rcurve", "rc"],
    ["fxi"]
  ]);
  registerSubControls("bmod", [
    ["bus", "b"],
    ["control", "c"],
    ["subControl", "sc"],
    ["depth", "dep", "dr"],
    ["depthabs", "da"],
    ["dc"],
    ["fxi"]
  ]);
  Pattern.prototype.modulate = function(type, config, idPat) {
    config = { control: undefined, ...config };
    const modulatorKeys = ["lfo", "env", "bmod"];
    if (!modulatorKeys.includes(type)) {
      logger(`[core] Modulation type ${type} not found. Please use one of 'lfo', 'env', 'bmod'`);
      return this;
    }
    let output = this;
    let defaultValue = undefined;
    output = output.fmap((v2) => (id) => ({ v: v2, id })).appLeft(reify(idPat));
    for (const [rawKey, value] of Object.entries(config)) {
      const key = getMainSubcontrolName(type, rawKey);
      const valuePat = reify(value);
      output = output.fmap(({ v: v2, id }) => (c) => {
        if (defaultValue === undefined) {
          let control2 = getControlName(Object.keys(v2).at(-1));
          if (modulatorKeys.includes(control2)) {
            control2 = `${control2}_${[...v2[control2].__ids].at(-1)}`;
          }
          defaultValue = control2;
        }
        v2[type] ??= { __ids: new Set };
        const t = v2[type];
        id ??= t.__ids.size;
        t[id] ??= { control: defaultValue };
        t.__ids.add(id);
        if (c === undefined)
          return { v: v2, id };
        if (key === "control" || key === "subControl") {
          t[id][key] = getControlName(c);
        } else {
          t[id][key] = c;
        }
        return { v: v2, id };
      }).appLeft(valuePat);
    }
    return output.fmap(({ v: v2 }) => v2);
  };
  var lfo = (config) => pure({}).lfo(config);
  Pattern.prototype.lfo = function(config, id) {
    return this.modulate("lfo", config, id);
  };
  var env = (config) => pure({}).env(config);
  Pattern.prototype.env = function(config, id) {
    return this.modulate("env", config, id);
  };
  var bmod = (config) => pure({}).bmod(config);
  Pattern.prototype.bmod = function(config, id) {
    return this.modulate("bmod", config, id);
  };
  var { transient } = registerControl(["transient", "transsustain"]);
  var { FXrelease, FXrel, FXr, fxr } = registerControl("FXrelease", "FXrel", "FXr", "fxr");
  var hurry = register("hurry", function(r, pat) {
    return pat._fast(r).mul(pure({ speed: r }));
  });
  var { juxBy, juxby } = register(["juxBy", "juxby"], function(by, func, pat) {
    by /= 2;
    const elem_or = function(dict2, key, dflt) {
      if (key in dict2) {
        return dict2[key];
      }
      return dflt;
    };
    const left = pat.withValue((val2) => ({ ...val2, pan: elem_or(val2, "pan", 0.5) - by }));
    const right = func(pat.withValue((val2) => ({ ...val2, pan: elem_or(val2, "pan", 0.5) + by })));
    return stack(left, right).setSteps(lcm(left._steps, right._steps));
  });
  var { juxFlipBy, juxflipby, fluxBy, fluxby } = register(["juxFlipBy", "juxflipby", "fluxBy", "fluxby"], function(by, func, pat) {
    return pat.juxBy(slowcat(by, -by), func);
  });
  var jux = register("jux", function(func, pat) {
    return pat._juxBy(1, func);
  });
  var { juxFlip, flux } = register(["juxFlip", "juxflip", "flux"], function(func, pat) {
    return pat._juxFlipBy(1, func);
  });
  var echo = register("echo", function(times, time, feedback, pat) {
    return pat._echoWith(times, time, (pat, i2) => pat.gain(Math.pow(feedback, i2)));
  });
  var stut = register("stut", function(times, feedback, time, pat) {
    return pat._echoWith(times, time, (pat, i2) => pat.gain(Math.pow(feedback, i2)));
  });
  var hsla = register("hsla", (h, s2, l, a, pat) => {
    return pat.color(`hsla(${h}turn,${s2 * 100}%,${l * 100}%,${a})`);
  });
  var hsl = register("hsl", (h, s2, l, pat) => {
    return pat.color(`hsl(${h}turn,${s2 * 100}%,${l * 100}%)`);
  });
  var chop = register("chop", function(n2, pat) {
    const slices = Array.from({ length: n2 }, (x, i2) => i2);
    const slice_objects = slices.map((i2) => ({ begin: i2 / n2, end: (i2 + 1) / n2 }));
    const merge = function(a, b) {
      if ("begin" in a && "end" in a && a.begin !== undefined && a.end !== undefined) {
        const d = a.end - a.begin;
        b = { begin: a.begin + b.begin * d, end: a.begin + b.end * d };
      }
      return { ...a, ...b };
    };
    const func = function(o) {
      return sequence(slice_objects.map((slice_o) => merge(o, slice_o)));
    };
    return pat.squeezeBind(func).setSteps(fraction_default(n2).mulmaybe(pat._steps));
  });
  var striate = register("striate", function(n2, pat) {
    const slices = Array.from({ length: n2 }, (x, i2) => i2);
    const slice_objects = slices.map((i2) => ({ begin: i2 / n2, end: (i2 + 1) / n2 }));
    const slicePat = slowcat(...slice_objects);
    return pat.set(slicePat)._fast(n2).setSteps(fraction_default(n2).mulmaybe(pat._steps));
  });
  var _loopAt = function(factor, pat, cps2 = 0.5) {
    return pat.speed(1 / factor * cps2).unit("c").slow(factor);
  };
  var { loopAt, loopat } = register(["loopAt", "loopat"], function(factor, pat) {
    const steps = pat._steps ? pat._steps.div(factor) : undefined;
    return new Pattern((state) => _loopAt(factor, pat, state.controls._cps).query(state), steps);
  });
  var slice = register("slice", function(npat, ipat, opat) {
    return npat.innerBind((n2) => ipat.outerBind((i2) => opat.outerBind((o) => {
      o = o instanceof Object ? o : { s: o };
      const begin2 = Array.isArray(n2) ? n2[i2] : i2 / n2;
      const end2 = Array.isArray(n2) ? n2[i2 + 1] : (i2 + 1) / n2;
      return pure({ begin: begin2, end: end2, _slices: n2, ...o });
    }))).setSteps(ipat._steps);
  }, { patternify: false });
  var splice = register("splice", function(npat, ipat, opat) {
    const sliced = slice(npat, ipat, opat);
    return new Pattern((state) => {
      const cps2 = state.controls._cps || 1;
      const haps = sliced.query(state);
      return haps.map((hap) => hap.withValue((v2) => ({
        ...{
          speed: cps2 / v2._slices / hap.whole.duration * (v2.speed || 1),
          unit: "c"
        },
        ...v2
      })));
    }).setSteps(ipat._steps);
  }, { patternify: false });
  var fit = register("fit", (pat) => pat.withHaps((haps, state) => haps.map((hap) => hap.withValue((v2) => {
    const slicedur = ("end" in v2 ? v2.end : 1) - ("begin" in v2 ? v2.begin : 0);
    return {
      ...v2,
      speed: (state.controls._cps || 1) / hap.whole.duration * slicedur,
      unit: "c"
    };
  }))));
  var { loopAtCps, loopatcps } = register(["loopAtCps", "loopatcps"], function(factor, cps2, pat) {
    return _loopAt(factor, pat, cps2);
  });
  var fadeGain = (p) => p < 0.5 ? 1 : 1 - (p - 0.5) / 0.5;
  var xfade = (a, pos, b) => {
    pos = reify(pos);
    a = reify(a);
    b = reify(b);
    let gaina = pos.fmap((v2) => ({ gain: fadeGain(v2) }));
    let gainb = pos.fmap((v2) => ({ gain: fadeGain(1 - v2) }));
    return stack(a.mul(gaina), b.mul(gainb));
  };
  Pattern.prototype.xfade = function(pos, b) {
    return xfade(this, pos, b);
  };
  var _distortWithAlg = function(name) {
    const func = function(args, pat) {
      const argsPat = reify(args).fmap((v2) => Array.isArray(v2) ? [...v2, name] : [v2, 1, name]);
      if (!pat) {
        return pure({}).distort(argsPat);
      }
      return pat.distort(argsPat);
    };
    Pattern.prototype[name] = function(args) {
      return func(args, this);
    };
    return func;
  };
  var soft = _distortWithAlg("soft");
  var hard = _distortWithAlg("hard");
  var cubic = _distortWithAlg("cubic");
  var diode = _distortWithAlg("diode");
  var asym = _distortWithAlg("asym");
  var fold = _distortWithAlg("fold");
  var sinefold = _distortWithAlg("sinefold");
  var chebyshev = _distortWithAlg("chebyshev");

  // src/guest-entry.js
  miniAllStrings();
  var lib = { ...exports_pattern, ...exports_mini, ...exports_controls };
  globalThis.Strudel = lib;
  for (const k of Object.keys(lib)) {
    if (!(k in globalThis)) {
      globalThis[k] = lib[k];
    }
  }
})();
