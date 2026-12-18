import { xf, exists, existance, equals, clamp, debounce, toFixed  } from '../functions.js';
import { formatTime, translate } from '../utils.js';
import { models } from '../models/models.js';
import { g } from './graph.js';
import liveSamples from '../live-samples.js';
import { smooth, bucket, hrRange } from './live-chart.js';
import { barWidths } from './bar-widths.js';
import { placeSamples } from './graph-place.js';



function powerToHeight(power, powerMax, viewPort) {
    const height = translate(power, 0, powerMax, 0, viewPort.height * 0.90);
    // console.log(`${viewPort.height} -> ${height}`);
    if(height < (viewPort.height * 0.10)) {
        return viewPort.height * 0.14;
    }
    return height;
}

function intervalsToMaxPower(intervals, ftp) {
    return intervals.reduce((highest, interval) => {
        interval.steps.forEach((step) => {
            const power = models.ftp.toAbsolute(step.power, ftp);
            if(power > highest) highest = power;
        });
        return highest;
    }, ftp * 1.6);
}

function Interval(acc, interval, width, ftp, powerMax, viewPort, index = 0) {
    const stepsLength = interval.steps.length;

    return acc + interval.steps.reduce((a, step) => {
        const power    = models.ftp.toAbsolute(step.power, ftp) ?? 0;
        const cadence  = step.cadence;
        const slope    = step.slope;
        const duration = step.duration;
        // a step's share of its interval's time (was an equal share each)
        const width    = (exists(duration) && interval.duration > 0)
            ? 100 * duration / interval.duration
            : 100 / stepsLength;
        const height   = powerToHeight(power, powerMax, viewPort);
        const zone     = (models.ftp.powerToZone(power, ftp)).name;
        const infoTime = formatTime({value: duration, format: 'mm:ss'});

        const powerAttr    = exists(power)    ? `power="${power}"` : '';
        const cadenceAttr  = exists(cadence)  ? `cadence="${cadence}"` : '';
        const slopeAttr    = exists(slope)    ? `slope="${slope}"` : '';
        const durationAttr = exists(duration) ? `duration="${infoTime}"` : '';

        return a +
            `<div class="graph--bar zone-${zone}" style="height: ${height}px; width: ${width}%" ${powerAttr} ${cadenceAttr} ${slopeAttr} ${durationAttr}></div>`;
    }, `<div class="graph--bar-group" data-i="${index}" style="width: ${width}px; flex: none;">`) + `</div>`;
}

function intervalsToGraph(workout, ftp, viewPort) {
    const intervals     = workout.intervals;
    const maxPower      = intervalsToMaxPower(intervals, ftp);
    // each group keeps its interval's index (data-i), so a skipped one never
    // shifts the rest
    const drawn         = intervals.map((interval, i) => [interval, i]).filter(([interval]) => exists(interval.duration));
    const widths        = barWidths(drawn.map(([interval]) => interval.duration),
                                    viewPort.width, globalThis.devicePixelRatio || 1);

    return drawn.reduce((acc, [interval, i], k) => {
        return Interval(acc, interval, widths[k], ftp, maxPower, viewPort, i);
    }, '<div class="graph--info--cont"></div>');
}

function renderInfo(args = {}) {
    const power    = exists(args.power)    ? `${args.power}W `: '';
    const cadence  = exists(args.cadence)  ? `${args.cadence}rpm `: '';
    const slope    = exists(args.slope)    ? `${toFixed(args.slope, 2)}%` : '';
    const duration = exists(args.duration) ? `${args.duration}min `: '';
    const distance = exists(args.distance) ? `${args.distance}m `: '';
    const dom      = args.dom;

    const intervalLeft = args.intervalRect.left;
    const contLeft     = args.contRect.left;
    const contWidth    = args.contRect.width;
    const left         = intervalLeft - contLeft;
    const bottom       = args.intervalRect.height;

    dom.info.style.display = 'block';
    dom.info.innerHTML = `<div>${power}</div><div>${cadence}</div><div>${slope}</div><div class="graph--info--time">${duration}</div>`;

    const width  = dom.info.getBoundingClientRect().width;
    const height = dom.info.getBoundingClientRect().height;
    const minHeight = (bottom + height + (40)); // fix 40
    dom.info.style.left = `min(${contWidth}px - ${width}px, ${left}px)`;

    if(window.innerHeight > minHeight) {
        dom.info.style.bottom = bottom;
    } else {
        dom.info.style.bottom = bottom - (minHeight - window.innerHeight);
    }
}

class WorkoutGraph extends HTMLElement {
    constructor() {
        super();
        this.workout = {};
        this.workoutStatus = "stopped";
        this.metricValue = 0;
        this.index = 0;
        this.minHeight = 30;
        this.type = 'workout';
    }
    connectedCallback() {
        const self = this;
        this.dom = {};
        this.$graphCont = document.querySelector('#graph-workout') ?? this;
        this.viewPort = this.getViewPort();
        this.abortController = new AbortController();
        this.signal = { signal: self.abortController.signal };

        this.debounced = {
            onWindowResize: debounce(
                self.onWindowResize.bind(this), 300, {trailing: true, leading: false},
            ),
        };


        xf.sub(`db:workout`, this.onWorkout.bind(this), this.signal);
        xf.sub(`db:ftp`, this.onFTP.bind(this), this.signal);

        xf.sub('db:intervalIndex', this.onIntervalIndex.bind(this), this.signal);
        xf.sub('db:distance', this.onDistance.bind(this), this.signal);
        xf.sub('db:page', this.onPage.bind(this), this.signal);
        xf.sub('db:lapTime', this.onLapTime.bind(this), this.signal);
        xf.sub('db:workoutStatus', this.onWorkoutStatus.bind(this), this.signal);
        xf.sub('live:sample', this.drawActual.bind(this), this.signal);
        this.now = {iv: 0, st: 0, stepLeft: 0};
        xf.sub('db:stepIndex', (v) => { this.now.st = v; }, this.signal);
        xf.sub('db:stepTime', (v) => { this.now.stepLeft = v; }, this.signal);

        this.addEventListener('mouseover', this.onHover.bind(this), this.signal);
        this.addEventListener('mouseout', this.onMouseOut.bind(this), this.signal);
        // window.addEventListener('resize', this.debounced.onWindowResize.bind(this), this.signal);
        window.addEventListener('resize', this.onWindowResize.bind(this), this.signal);
    }
    disconnectedCallback() {
        this.abortController.abort();
    }
    getViewPort() {
        // const rect = this.getBoundingClientRect();
        const rect = this.$graphCont.getBoundingClientRect();

        return {
            width: rect.width,
            height: rect.height,
            left: rect.left,
            aspectRatio: rect.width / rect.height,
        };
    }
    onFTP(value) {
        this.ftp = value;
        if(exists(this.workout.intervals)) this.render();
    }
    onPage(page) {
        if(equals(page, 'home')) {
            const viewPort = this.getViewPort();
            this.viewPort = viewPort;
            this.render();
        }
    }
    onWindowResize(e) {
        const viewPort = this.getViewPort();
        if(equals(viewPort.width, 0)) return;
        this.viewPort = viewPort;
        this.render();
    }
    onHover(e) {
        const self = this;
        const target = this.querySelector('.graph--bar:hover');
        if(exists(target)) {
            const power        = target.getAttribute('power');
            const cadence      = target.getAttribute('cadence');
            const slope        = target.getAttribute('slope');
            const duration     = target.getAttribute('duration');
            const distance     = target.getAttribute('distance');
            const intervalRect = target.getBoundingClientRect();

            this.renderInfo({
                power,
                cadence,
                slope,
                duration,
                distance,
                intervalRect,
                contRect: self.viewPort,
                dom: self.dom,
            });
        }
    }
    onMouseOut(e) {
        this.dom.info.style.display = 'none';
    }
    onWorkout(value) {
        this.workout = value; // this.workout = Object.assign({}, value);

        if(exists(value.intervals)) {
            this.type = 'workout';
        }
        if(exists(value.points)) {
            this.type = 'course';
        }

        if(!equals(this.viewPort.width, 0)) {
            this.render();
        }
    }
    onWorkoutStatus(value) {
        this.workoutStatus = value;
    }
    onIntervalIndex(index) {
        const self = this;
        this.index = index;
        if(this.now) this.now.iv = index;
        this.progress({index: self.index, dom: self.dom, parent: self, lapTime: self.lapTime});
    }
    onDistance(distance) {
        const self = this;
        if(exists(this.workout?.points)) {
            const totalDistance = this.workout.meta.distance;
            const $dom = self.dom;
            const $parent = self;
            const height = $parent.getBoundingClientRect().height;
            const width = $parent.getBoundingClientRect().width;
            const left = translate(distance, 0, totalDistance, 0, width);
            $dom.active.style.left   = `${left % width}px`;
            $dom.active.style.width  = `2px`;
            $dom.active.style.height = `${height}px`;

            if(equals(this.type, 'course')) {
                $dom.progress.style.left   = `${left % width}px`;
            }
        }
        return;
    }
    onLapTime(lapTime) {
        const self = this;
        this.lapTime = lapTime;
        if(equals(this.type, 'workout')) {
            this.progress({index: self.index, dom: self.dom, parent: self, lapTime: self.lapTime});
        }
    }
    progress(args = {}) {
        if(this.workoutStatus === "done") {
            return;
        }

        const index                 = args.index ?? 0;
        // a reload restores the ride's interval before its workout: the
        // graph can still hold the default one, with fewer intervals
        if(!this.workout?.intervals?.[index] || !args.dom?.intervals?.[index]) return;
        const lapTime               = args.lapTime ?? this.workout.intervals[index].duration;
        const $dom                  = args.dom;
        const $parent               = args.parent;
        const rect                  = $dom.intervals[index].getBoundingClientRect();
        const left                  = rect.left - $parent.getBoundingClientRect().left;
        const lapPercentageComplete = 1 - (lapTime / this.workout.intervals[index].duration);

        $dom.active.style.left   = `${left}px`;
        $dom.active.style.width  = `${rect.width}px`;
        $dom.active.style.height = `${$parent.getBoundingClientRect().height}px`;

        $dom.progress.style.width = `${left + (rect.width * lapPercentageComplete)}px`;
    }
    render() {
        const self = this;
        const progress = `<div id="progress" class="progress"></div><div id="progress-active"></div>`;

        if(equals(this.type, 'workout')) {
            this.innerHTML = progress +
                intervalsToGraph(this.workout, this.ftp, this.viewPort);

            this.dom.info      = this.querySelector('.graph--info--cont');
            this.dom.progress  = this.querySelector('#progress');
            this.dom.active    = this.querySelector('#progress-active');
            // indexed by the workout's interval, whatever was drawn
            this.dom.intervals = [];
            this.querySelectorAll('.graph--bar-group').forEach((el) => { this.dom.intervals[Number(el.dataset.i)] = el; });
            this.dom.steps     = this.querySelectorAll('.graph--bar');

            this.progress({index: self.index, dom: self.dom, parent: self, lapTime: self.lapTime});

            // what was actually ridden, drawn over the plan
            this.maxPower = intervalsToMaxPower(this.workout.intervals, this.ftp);
            this.insertAdjacentHTML('beforeend',
                `<svg class="workout-graph--actual" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;overflow:visible">` +
                `<polyline class="workout-graph--hr" fill="none" style="stroke: var(--zone-red, #ff6b6b)" stroke-width="1.4" stroke-linejoin="round" opacity="0.85" points=""/>` +
                `<polyline class="workout-graph--power" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" points=""/></svg>`);
            this.dom.actual = this.querySelector('.workout-graph--power');
            this.dom.hr     = this.querySelector('.workout-graph--hr');
            this.drawActual();
        }

        if(equals(this.type, 'course')) {
            this.innerHTML = progress +
                courseToGraph(this.workout, this.viewPort);

            this.dom.info     = this.querySelector('.graph--info--cont');
            this.dom.progress = this.querySelector('#progress');
            this.dom.active   = this.querySelector('#progress-active');
        }
    }
    renderInfo(args = {}) {
        renderInfo(args);
    }
    // Elapsed seconds to a point on the bars: find the interval the second
    // falls in and place it across that interval's bar group, so the line
    // lands on the same blocks the plan drew. 10 s of power, one point per
    // couple of pixels. Heart rate under it, on its own scale: 80 to 190 bpm
    // up the graph's height, widened (never narrowed) when the ride goes
    // outside it, as in the live chart above (rider, Dec 14, 2026: "The
    // bottom chart should get heart rate on it").
    drawActual() {
        if(!equals(this.type, 'workout') || !this.dom?.actual || !this.dom.intervals?.length) return;
        const rows = liveSamples.all();
        if(rows.length < 2) {
            this.dom.actual.setAttribute('points', '');
            this.dom.hr?.setAttribute('points', '');
            return;
        }

        const box = this.getBoundingClientRect();
        if(!box.width) return;
        // the workout's own timeline: each interval's start and end, and the
        // bar group drawn for it
        const ivs = this.workout.intervals ?? [];
        const ends = [];
        ivs.reduce((acc, iv) => { const e = acc + (Number(iv.duration) || 0); ends.push(e); return e; }, 0);
        const total = ends[ends.length - 1] || 1;
        const rects = ivs.map((iv, i) => {
            const el = this.dom.intervals[i];
            if(!el) return null;
            const r = el.getBoundingClientRect();
            return { left: r.left - box.left, width: r.width };
        });

        const toX = (t) => {
            if(t >= total || t < 0) return null;
            const i = ends.findIndex((e) => t < e);
            const g = rects[i];
            if(!g) return null;
            const start = i > 0 ? ends[i - 1] : 0;
            return g.left + g.width * (t - start) / Math.max(1, ends[i] - start);
        };
        // each second at its step (graph-place.js), in workout order; only
        // this workout's seconds when another ran earlier in the ride (a
        // reloaded ride's seconds carry no run and stay)
        const cur = rows.reduce((m, r) => (r.run > m ? r.run : m), -1);
        const mine = cur >= 0 ? rows.filter((r) => r.run === undefined || r.run === cur) : rows;
        const ps = smooth(mine.map((r) => r.w || 0), 10);
        const smoothed = mine.map((r, i) => ({...r, w: ps[i]}));
        const placed = placeSamples(smoothed, this.workout,
            {...this.now, running: this.workoutStatus === 'started'})
            .filter((p) => p.pos < total)
            .sort((a, b) => a.pos - b.pos);
        const pts = placed.map((p) => ({ t: p.pos, w: p.row.w, hr: p.row.hr }));
        const cols = Math.max(20, Math.round(box.width / 2));
        const viewPort = { height: this.viewPort.height };
        const h = box.height;
        const line = bucket(pts, cols, (r) => r.w)
              .map(([t, w]) => [toX(t), h - Math.min(h, powerToHeight(w, this.maxPower, viewPort))])
              .filter(([px]) => px != null)
              .map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`);
        this.dom.actual.setAttribute('points', line.join(' '));

        if(!this.dom.hr) return;
        const hrPts = pts.filter((r) => r.hr > 0);
        if(hrPts.length < 2) { this.dom.hr.setAttribute('points', ''); return; }
        // a new ride starts the axis over
        if(!this.hrAxis || rows.length < (this.hrAxisLen ?? 0)) this.hrAxis = [80, 190];
        this.hrAxisLen = rows.length;
        const hb = bucket(hrPts, cols, (r) => r.hr);
        this.hrAxis = hrRange(hb.map(([, v]) => v), this.hrAxis);
        const [lo, hi] = this.hrAxis;
        const hrLine = hb
              .map(([t, v]) => [toX(t), h - (h * 0.95) * (v - lo) / (hi - lo)])
              .filter(([px]) => px != null)
              .map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`);
        this.dom.hr.setAttribute('points', hrLine.join(' '));
    }
}

customElements.define('workout-graph', WorkoutGraph);



function Segment(points, prop) {
    return points.reduce((acc, point, i) => {
        const value = point[prop];
        if(value > acc.max) acc.max = value;
        if(value < acc.min) acc.min = value;
        if(equals(i, 0)) { acc.min = value; acc.start = value; };
        if(equals(i, points.length-1)) acc.end = value;
        return acc;
    }, {min: 0, max: 0, start: 0, end: 0,});
}

function scale(value, max = 100) {
    return 100 * (value/max);
}

function courseToGraph(course, viewPort) {
    const altitudeSpec  = Segment(course.points, 'y');

    const distanceTotal = course.meta.distance;
    const aspectRatio   = viewPort.aspectRatio;
    const yOffset       = Math.min(altitudeSpec.min, altitudeSpec.start, altitudeSpec.end);
    const yMax          = (altitudeSpec.max - altitudeSpec.min);
    const yScale        = (1 / ((aspectRatio * yMax) / distanceTotal));
    const flatness      = ((altitudeSpec.max - altitudeSpec.min));
    const altitudeScale = yScale * ((flatness < 100) ? 0.2 : 0.7);

    const viewBox = { width: distanceTotal, height: yMax, };

    // console.table({distanceTotal, yMax, aspectRatio, yScale, flatness, altitudeScale, altitudeSpec});

    const track = course.pointsSimplified.reduce((acc, p, i, xs) => {
        const color = g.slopeToColor(p.slope);

        const px1 = p.x;
        const px2 = xs[i+1]?.x ?? px1;
        const py1 = p.y;
        const py2 = xs[i+1]?.y ?? py1;

        const x1 = px1;
        const y1 = yMax;
        const x2 = px1;
        const y2 = yMax - ((py1-yOffset) * altitudeScale);
        const x3 = px2;
        const y3 = yMax - ((py2-yOffset) * altitudeScale);
        const x4 = px2;
        const y4 = yMax;

        return acc + `<polygon points="${x1},${y1} ${x2},${y2} ${x3},${y3} ${x4},${y4}" stroke="none" fill="${color}" class="graph--bar" index="${i}" slope="${p.slope}" />`;

    }, ``);

    const display =
          `<altitude-value class="elevation--value altitude--value">${altitudeSpec.start ?? '--'}</altitude-value>
        <ascent-value class="elevation--value ascent--value">0.0</ascent-value>`;

    return `${display}<div class="graph--info--cont"></div><svg class="graph--bar-group" width="100%" height="100%" viewBox="0 0 ${viewBox.width} ${viewBox.height}" preserveAspectRatio="xMinYMax meet">${track}</svg>`;
}

export {
    WorkoutGraph,
    intervalsToGraph,
    courseToGraph,
    renderInfo,
};

