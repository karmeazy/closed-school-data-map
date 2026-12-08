(() => {
  const canvas = document.querySelector('#viewer');
  const status = document.querySelector('#status');
  const stage = document.querySelector('#stage');
  const hintButton = document.querySelector('#school-hint');
  const hintTitle = document.querySelector('#interaction-copy');
  const revealNote = document.querySelector('#reveal-note');
  const resetButton = document.querySelector('#school-reset');
  const rail = document.querySelector('#rail-dots');
  // Decorative rail: one dot in each map category color, with white dots around it.
  if (rail) {
    const accents=['#A6FF32','#B078FF','#008CFF','#FF00C3'];
    for(let row=0;row<21;row++){
      const dot=document.createElement('i');
      if(row>=9&&row<13)dot.style.background=accents[row-9];
      rail.appendChild(dot);
    }
  }

  function fail(message) {
    status.textContent = message;
    status.classList.add('error');
    window.dispatchEvent(new Event('main-scene-error'));
    if (hintButton) hintButton.hidden = true;
  }

  let modelBuffer;

  try {
    const encoded = window.SCHOOL_MODEL_BASE64;
    if (!encoded) throw new Error('Missing model-data.js');

    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    if (
      new DataView(bytes.buffer).getUint32(0, true) !==
      0x46546c67
    ) {
      throw new Error('Invalid GLB data');
    }

    modelBuffer = bytes.buffer;
    delete window.SCHOOL_MODEL_BASE64;
  } catch (_) {
    fail('model-data.js 파일이 같은 폴더에 있는지 확인해 주세요.');
    return;
  }

  let renderer;

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true
    });
  } catch (_) {
    fail('3D 표시를 시작하지 못했습니다. WebGL을 지원하는 브라우저에서 열어 주세요.');
    return;
  }

  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;

  const scene = new THREE.Scene();
  scene.background = null;

  const camera = new THREE.PerspectiveCamera(
    40, 1, 0.1, 10000
  );
  camera.up.set(0, 0, 1);

  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.65;

  scene.add(new THREE.AmbientLight(0xffffff, 1.1));

  const light = new THREE.DirectionalLight(0xffffff, 0.5);
  light.position.set(1, -1, 2);
  scene.add(light);

  const FIXED = {
    position: [
      -12.47118356716836,
      -17.257218515512747,
      -16.64397519424068
    ],
    size: 19.609370103993783,
    rotation: 0.8726646259971648,
    lift: 0.24309136492554276
  };

  const time = { value: -1 };

  // 면·파티클 컬러
  const color = {
    value: new THREE.Color('#FF00C3')
  };

  const reducedMotion = matchMedia(
    '(prefers-reduced-motion: reduce)'
  );

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  let terrain;
  let school;
  let body;
  let particles;
  let phase = 'ready';
  let startedAt = null;

  const releaseGLSL = `
    float releaseAt(vec3 p) {
      vec3 cell = floor(p * 35.0);

      float noise = fract(
        sin(
          dot(cell, vec3(12.9898, 78.233, 37.719))
        ) * 43758.5453
      );

      return
        clamp((p.x + 1.5) / 3.0, 0.0, 1.0) * 0.65
        + noise * 0.22;
    }
  `;

  function drawingMaterial(opacity, hatch) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: time,
        uColor: color,
        uOpacity: { value: opacity }
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,

      vertexShader: `
        varying vec3 vP;

        void main() {
          vP = position;
          gl_Position =
            projectionMatrix *
            modelViewMatrix *
            vec4(position, 1.0);
        }
      `,

      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vP;

        ${releaseGLSL}

        void main() {
          if (
            uTime >= 0.0 &&
            uTime >= releaseAt(vP)
          ) discard;

          float alpha = uOpacity;

          ${
            hatch
              ? `
                alpha += step(
                  0.94,
                  fract((vP.x + vP.y + vP.z) * 65.0)
                ) * 0.045;
              `
              : ''
          }

          gl_FragColor = vec4(uColor, alpha);
        }
      `
    });
  }

  // 화면 기준 1px 도면 선
  function makeThickLines(linePositions) {
    const starts = [];
    const ends = [];
    const corners = [];
    const vertices = [];

    const quad = [
      [0, -1], [1, -1], [1, 1],
      [0, -1], [1, 1], [0, 1]
    ];

    for (let i = 0; i < linePositions.length; i += 6) {
      const a = linePositions.slice(i, i + 3);
      const b = linePositions.slice(i + 3, i + 6);

      for (const [t, side] of quad) {
        starts.push(...a);
        ends.push(...b);
        corners.push(t, side);
        vertices.push(...(t === 0 ? a : b));
      }
    }

    const geometry = new THREE.BufferGeometry();

    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(vertices, 3)
    );
    geometry.setAttribute(
      'aStart',
      new THREE.Float32BufferAttribute(starts, 3)
    );
    geometry.setAttribute(
      'aEnd',
      new THREE.Float32BufferAttribute(ends, 3)
    );
    geometry.setAttribute(
      'aCorner',
      new THREE.Float32BufferAttribute(corners, 2)
    );

    const material = drawingMaterial(1.0, false);

    // 선에만 별도 컬러 적용
    material.uniforms.uColor = {
      value: new THREE.Color('#FFA0E1')
    };

    material.uniforms.uViewport = {
      value: new THREE.Vector2(1, 1)
    };

    material.uniforms.uLineWidth = {
      value: 1.0
    };

    material.vertexShader = `
      uniform vec2 uViewport;
      uniform float uLineWidth;

      attribute vec3 aStart;
      attribute vec3 aEnd;
      attribute vec2 aCorner;

      varying vec3 vP;

      void main() {
        vec4 a =
          projectionMatrix *
          modelViewMatrix *
          vec4(aStart, 1.0);

        vec4 b =
          projectionMatrix *
          modelViewMatrix *
          vec4(aEnd, 1.0);

        vec2 delta =
          (b.xy / b.w - a.xy / a.w) * uViewport;

        float len = length(delta);

        vec2 direction = len > 0.00001
          ? delta / len
          : vec2(1.0, 0.0);

        vec2 normal = vec2(
          -direction.y,
          direction.x
        );

        vec4 clip = mix(a, b, aCorner.x);

        clip.xy +=
          normal *
          aCorner.y *
          uLineWidth /
          uViewport *
          clip.w;

        vP = mix(aStart, aEnd, aCorner.x);
        gl_Position = clip;
      }
    `;

    const lines = new THREE.Mesh(geometry, material);
    lines.frustumCulled = false;

    lines.onBeforeRender = () => {
      material.uniforms.uViewport.value.set(
        Math.max(canvas.clientWidth, 1),
        Math.max(canvas.clientHeight, 1)
      );
    };

    return lines;
  }

  function makeSchool() {
    school = new THREE.Group();

    school.position.fromArray(FIXED.position);
    school.position.z += FIXED.lift;
    school.scale.setScalar(FIXED.size);
    school.rotation.z = FIXED.rotation;

    // ㄱ자 본동
    const outline = [
      [-1.35, -0.9],
      [-0.79, -0.9],
      [-0.79, -0.3],
      [1.35, -0.3],
      [1.35, 0.3],
      [-1.35, 0.3]
    ];

    const shape = new THREE.Shape();

    outline.forEach((p, i) => {
      if (i === 0) shape.moveTo(p[0], p[1]);
      else shape.lineTo(p[0], p[1]);
    });

    shape.closePath();

    const mainGeometry = new THREE.ExtrudeGeometry(shape, {
      depth: 0.5,
      bevelEnabled: false,
      steps: 1,
      curveSegments: 1
    });

    // 중앙 시계탑
    const towerGeometry = new THREE.BoxGeometry(
      0.48, 0.68, 0.78
    );
    towerGeometry.translate(0, 0, 0.39);

    const A = [-0.29, -0.38, 0.78];
    const B = [0.29, -0.38, 0.78];
    const C = [0, -0.38, 0.98];

    const D = [-0.29, 0.38, 0.78];
    const E = [0.29, 0.38, 0.78];
    const F = [0, 0.38, 0.98];

    const roofGeometry = new THREE.BufferGeometry();

    roofGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        ...A, ...B, ...C,
        ...D, ...F, ...E,
        ...A, ...C, ...F,
        ...A, ...F, ...D,
        ...B, ...E, ...F,
        ...B, ...F, ...C,
        ...A, ...D, ...E,
        ...A, ...E, ...B
      ], 3)
    );

    // [폭, 깊이, 높이, 중심X, 중심Y, 바닥Z]
    const detailBoxes = [
      // 현관 차양
      [0.64, 0.32, 0.035, 0, -0.48, 0.30],

      // 차양 기둥
      [0.028, 0.028, 0.225, -0.25, -0.59, 0.075],
      [0.028, 0.028, 0.225, 0.25, -0.59, 0.075],

      // 현관 앞 3단 계단
      [0.68, 0.18, 0.075, 0, -0.57, 0],
      [0.68, 0.08, 0.05, 0, -0.70, 0],
      [0.68, 0.08, 0.025, 0, -0.78, 0]
    ];

    const detailGeometries = detailBoxes.map(
      ([w, d, h, x, y, z]) => {
        const g = new THREE.BoxGeometry(w, d, h);
        g.translate(x, y, z + h / 2);
        return g;
      }
    );

    // 모든 건물 면을 하나로 결합
    const geometry = new THREE.BufferGeometry();
    const mergedPositions = [];

    [
      mainGeometry,
      towerGeometry,
      roofGeometry,
      ...detailGeometries
    ].forEach(g => {
      const attribute = g.getAttribute('position');
      const index = g.index;
      const count = index ? index.count : attribute.count;

      for (let i = 0; i < count; i++) {
        const j = index ? index.getX(i) : i;

        mergedPositions.push(
          attribute.getX(j),
          attribute.getY(j),
          attribute.getZ(j)
        );
      }

      g.dispose();
    });

    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(mergedPositions, 3)
    );
    
    body = new THREE.Mesh(
      geometry,
      drawingMaterial(0.80, true)
    );

    // 앞면이 깊이를 기록해서 후면 도면 선을 가립니다.
    body.material.depthWrite = true;
    body.material.side = THREE.FrontSide;
    body.material.polygonOffset = true;
    body.material.polygonOffsetFactor = 1;
    body.material.polygonOffsetUnits = 1;
    body.renderOrder = 1;

    school.add(body);

    const linePositions = [];

    function line(a, b) {
      linePositions.push(...a, ...b);
    }

    // 입체 박스의 모서리
    function wireBox(w, d, h, x, y, z) {
      const base = [
        [x - w / 2, y - d / 2, z],
        [x + w / 2, y - d / 2, z],
        [x + w / 2, y + d / 2, z],
        [x - w / 2, y + d / 2, z]
      ];

      const top = p => [p[0], p[1], p[2] + h];

      base.forEach((p, i) => {
        const q = base[(i + 1) % 4];
        line(p, q);
        line(top(p), top(q));
        line(p, top(p));
      });
    }

    detailBoxes.forEach(box => wireBox(...box));

    // 기단·층별 수평 띠·지붕 난간
    for (
      const z of [0, 0.025, 0.23, 0.25, 0.48, 0.5, 0.535]
    ) {
      outline.forEach((p, i) => {
        const q = outline[(i + 1) % outline.length];

        line(
          [p[0], p[1], z],
          [q[0], q[1], z]
        );
      });
    }

    outline.forEach(p => {
      line(
        [p[0], p[1], 0],
        [p[0], p[1], 0.535]
      );
    });

    // 교실 창문: 이중 프레임·세로 분할·창턱
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length];

      const length = Math.hypot(
        q[0] - p[0],
        q[1] - p[1]
      );

      const bays = Math.max(
        1,
        Math.round(length / 0.40)
      );

      const normal = [
        (q[1] - p[1]) / length,
        -(q[0] - p[0]) / length
      ];

      const at = (t, z, depth = 0) => [
        p[0] + (q[0] - p[0]) * t + normal[0] * depth,
        p[1] + (q[1] - p[1]) * t + normal[1] * depth,
        z
      ];

      for (let j = 0; j < bays; j++) {
        const left = (j + 0.10) / bays;
        const right = (j + 0.90) / bays;

        const leftX = at(left, 0)[0];
        const rightX = at(right, 0)[0];

        // 중앙 현관과 겹치는 창은 생략
        if (
          Math.abs(p[1] - q[1]) < 0.0001 &&
          Math.abs(Math.abs(p[1]) - 0.3) < 0.001 &&
          Math.min(leftX, rightX) < 0.26 &&
          Math.max(leftX, rightX) > -0.26
        ) {
          continue;
        }

        if (j > 0) {
          line(
            at(j / bays, 0.025),
            at(j / bays, 0.48)
          );
        }

        for (let floor = 0; floor < 2; floor++) {
          const bottom = floor * 0.25 + 0.065;
          const top = floor * 0.25 + 0.205;

          const rect = (l, r, b, t, depth) => {
            line(at(l, b, depth), at(r, b, depth));
            line(at(r, b, depth), at(r, t, depth));
            line(at(r, t, depth), at(l, t, depth));
            line(at(l, t, depth), at(l, b, depth));
          };

          // 외측 프레임
          rect(left, right, bottom, top, 0.002);

          // 안쪽 프레임
          rect(
            left + 0.012 / bays,
            right - 0.012 / bays,
            bottom + 0.01,
            top - 0.01,
            0.006
          );

          // 세로 창살
          for (const fraction of [1 / 3, 2 / 3]) {
            const t = left + (right - left) * fraction;

            line(
              at(t, bottom, 0.006),
              at(t, top, 0.006)
            );
          }

          // 하부 가로 분할
          line(
            at(left, bottom + 0.035, 0.006),
            at(right, bottom + 0.035, 0.006)
          );

          // 돌출 창턱
          line(
            at(left, bottom - 0.012, 0.018),
            at(right, bottom - 0.012, 0.018)
          );

          line(
            at(left, bottom, 0.002),
            at(left, bottom - 0.012, 0.018)
          );

          line(
            at(right, bottom, 0.002),
            at(right, bottom - 0.012, 0.018)
          );
        }
      }
    });

    // 본동 지붕 구조선
    for (let x = -1.25; x < 1.35; x += 0.24) {
      line(
        [x, x < -0.79 ? -0.9 : -0.3, 0.5],
        [x, 0.3, 0.5]
      );
    }

    // 시계탑 외곽선
    const corners = [
      [-0.24, -0.34],
      [0.24, -0.34],
      [0.24, 0.34],
      [-0.24, 0.34]
    ];

    for (const z of [0, 0.5, 0.78]) {
      corners.forEach((p, i) => {
        const q = corners[(i + 1) % corners.length];

        line(
          [p[0], p[1], z],
          [q[0], q[1], z]
        );
      });
    }

    corners.forEach(p => {
      line(
        [p[0], p[1], 0],
        [p[0], p[1], 0.78]
      );
    });

    [
      [A, B], [B, C], [C, A],
      [D, E], [E, F], [F, D],
      [A, D], [B, E], [C, F]
    ].forEach(pair => line(...pair));

    // 시계탑 처마선
    line(
      [-0.29, -0.38, 0.765],
      [0.29, -0.38, 0.765]
    );

    line(
      [-0.29, 0.38, 0.765],
      [0.29, 0.38, 0.765]
    );

    // 시계탑 측면의 작은 수직창
    for (const x of [-0.242, 0.242]) {
      for (const y of [-0.16, 0.04]) {
        line([x, y, 0.55], [x, y + 0.10, 0.55]);
        line([x, y + 0.10, 0.55], [x, y + 0.10, 0.71]);
        line([x, y + 0.10, 0.71], [x, y, 0.71]);
        line([x, y, 0.71], [x, y, 0.55]);
        line([x, y + 0.05, 0.55], [x, y + 0.05, 0.71]);
      }
    }

    // 앞뒤 시계·현관
    for (const y of [-0.342, 0.342]) {
      const centerZ = 0.65;

      // 이중 시계 테두리
      for (const radius of [0.085, 0.097]) {
        for (let i = 0; i < 48; i++) {
          const a = i / 48 * Math.PI * 2;
          const b = (i + 1) / 48 * Math.PI * 2;

          line(
            [
              Math.cos(a) * radius,
              y,
              centerZ + Math.sin(a) * radius
            ],
            [
              Math.cos(b) * radius,
              y,
              centerZ + Math.sin(b) * radius
            ]
          );
        }
      }

      // 시곗바늘
      line(
        [0, y, centerZ],
        [0, y, centerZ + 0.055]
      );

      line(
        [0, y, centerZ],
        [0.044, y, centerZ - 0.018]
      );

      // 12개 눈금
      for (let i = 0; i < 12; i++) {
        const angle = i * Math.PI / 6;

        line(
          [
            Math.cos(angle) * 0.067,
            y,
            centerZ + Math.sin(angle) * 0.067
          ],
          [
            Math.cos(angle) * 0.078,
            y,
            centerZ + Math.sin(angle) * 0.078
          ]
        );
      }

      // 유리 양개문
      const doorBottom = y < 0 ? 0.075 : 0;

      line([-0.15, y, doorBottom], [-0.15, y, 0.285]);
      line([-0.15, y, 0.285], [0.15, y, 0.285]);
      line([0.15, y, 0.285], [0.15, y, doorBottom]);
      line([-0.15, y, doorBottom], [0.15, y, doorBottom]);
      line([0, y, doorBottom], [0, y, 0.285]);
      line([-0.15, y, 0.235], [0.15, y, 0.235]);

      // 문 손잡이
      for (const x of [-0.018, 0.018]) {
        line([x, y, 0.13], [x, y, 0.18]);
      }

      // 현관 위 가로 채광창
      line([-0.15, y, 0.365], [0.15, y, 0.365]);
      line([0.15, y, 0.365], [0.15, y, 0.445]);
      line([0.15, y, 0.445], [-0.15, y, 0.445]);
      line([-0.15, y, 0.445], [-0.15, y, 0.365]);

      for (const x of [-0.05, 0.05]) {
        line([x, y, 0.365], [x, y, 0.445]);
      }
    }

    const drawingLines = makeThickLines(linePositions);
    drawingLines.material.depthTest = true;
    drawingLines.material.depthWrite = false;
    drawingLines.renderOrder = 2;
    school.add(drawingLines);

    // 건물 전체 표면에서 입자 생성
    const triangles = [];
    const attribute = geometry.getAttribute('position');
    const index = geometry.index;
    const vertexCount = index ? index.count : attribute.count;

    let totalArea = 0;

    for (let i = 0; i < vertexCount; i += 3) {
      const vertices = [0, 1, 2].map(k => {
        return new THREE.Vector3().fromBufferAttribute(
          attribute,
          index ? index.getX(i + k) : i + k
        );
      });

      totalArea += new THREE.Triangle(...vertices).getArea();

      triangles.push({
        vertices,
        area: totalArea
      });
    }

    const count = 6500;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const point = new THREE.Vector3();

      if (i % 3 === 0) {
        const offset = Math.floor(
          Math.random() * linePositions.length / 6
        ) * 6;

        point.fromArray(linePositions, offset).lerp(
          new THREE.Vector3().fromArray(
            linePositions,
            offset + 3
          ),
          Math.random()
        );
      } else {
        const target = Math.random() * totalArea;

        const vertices = triangles.find(
          item => item.area >= target
        ).vertices;

        const u = Math.sqrt(Math.random());
        const v = Math.random();

        point.copy(vertices[0])
          .multiplyScalar(1 - u)
          .addScaledVector(vertices[1], u * (1 - v))
          .addScaledVector(vertices[2], u * v);
      }

      point.toArray(positions, i * 3);

      velocities.set([
        (Math.random() - 0.3) * 1.15,
        (Math.random() - 0.5) * 0.85,
        0.25 + Math.random()
      ], i * 3);
    }

    const particleGeometry = new THREE.BufferGeometry();

    particleGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(positions, 3)
    );

    particleGeometry.setAttribute(
      'aVelocity',
      new THREE.BufferAttribute(velocities, 3)
    );

    const particleMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: time,
        uColor: color
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,

      vertexShader: `
        uniform float uTime;
        attribute vec3 aVelocity;
        varying float vAlpha;

        ${releaseGLSL}

        void main() {
          float age = uTime - releaseAt(position);
          float t = max(age, 0.0);

          vec3 p =
            position +
            aVelocity * t +
            vec3(
              sin(t * 3.0 + position.z * 9.0) * t * 0.1,
              0.0,
              t * t * 0.12
            );

          vAlpha =
            step(0.0, age) *
            (1.0 - smoothstep(0.15, 1.65, t)) * 0.7;

          gl_Position =
            projectionMatrix *
            modelViewMatrix *
            vec4(p, 1.0);

          gl_PointSize = 2.0;
        }
      `,

      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;

        void main() {
          float d = length(gl_PointCoord - 0.5);

          if (d > 0.5 || vAlpha < 0.01) discard;

          gl_FragColor = vec4(
            uColor,
            vAlpha * (1.0 - smoothstep(0.15, 0.5, d))
          );
        }
      `
    });

    particles = new THREE.Points(
      particleGeometry,
      particleMaterial
    );

    particles.renderOrder = 3;
    particles.visible = false;
    particles.frustumCulled = false;

    school.add(particles);
    scene.add(school);
    school.updateMatrixWorld(true);
  }

  function finish() {
    phase = 'gone';
    startedAt = null;

    school.visible = false;
    canvas.style.cursor = 'grab';
    hintButton.hidden = true;
    revealNote.hidden = Boolean(window.schoolMemory?.getState?.().active);

    status.textContent =
      '학교가 사라지고 빈 부지가 남았습니다.';
  }

  function dissolve() {
    if (phase !== 'ready') return;

    window.schoolMemory?.play(terrain);
    phase = 'dissolving';
    hintButton.disabled = true;
    hintButton.classList.add('is-dissolving');
    hintButton.hidden = true;
    revealNote.hidden = true;

    if (reducedMotion.matches) {
      finish();
      return;
    }

    startedAt = performance.now();
    time.value = 0;
    particles.visible = true;
  }

  function resetSchool() {
    if (!school) return;
    window.schoolMemory?.stop();
    phase = 'ready';
    startedAt = null;
    time.value = -1;
    school.visible = true;
    particles.visible = false;
    revealNote.hidden = true;
    hintButton.disabled = false;
    hintButton.classList.remove('is-dissolving');
    hintTitle.textContent = '문을 닫은 학교와 그 자리에 남은 공간.';
    status.textContent = '학교를 다시 표시했습니다.';
    updateHint();
  }
  hintButton.addEventListener('click', () => { if (school) dissolve(); });
  resetButton.addEventListener('click', resetSchool);
  canvas.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (school && phase === 'ready') dissolve();
    }
  });
  const hintPoint = new THREE.Vector3();
  function updateHint() {
    if (!school || phase === 'dissolving' || (phase === 'gone' && window.schoolMemory?.getState?.().active)) {
      hintButton.hidden = true;
      revealNote.hidden = true;
      return;
    }
    const gone = phase === 'gone';
    const tooltip = gone ? revealNote : hintButton;
    (gone ? hintButton : revealNote).hidden = true;
    // Keep the completion message anchored to the vacant site, including while orbiting.
    hintPoint.set(0.45, -0.34, gone ? 0.1 : 0.98).applyMatrix4(school.matrixWorld).project(camera);
    if (hintPoint.z < -1 || hintPoint.z > 1 || Math.abs(hintPoint.x) > 1.2 || Math.abs(hintPoint.y) > 1.2) {
      tooltip.hidden = true;
      return;
    }
    tooltip.hidden = false;
    const width = stage.clientWidth-(stage.clientWidth>700?(document.querySelector('.intro-panel')?.offsetWidth||0):0), height = stage.clientHeight;
    const x = (hintPoint.x + 1) * width / 2 + 22;
    const y = (1 - hintPoint.y) * height / 2 - (gone ? tooltip.offsetHeight + 25 : 78);
    tooltip.style.left = Math.max(16, Math.min(x, width - tooltip.offsetWidth - 16)) + 'px';
    tooltip.style.top = Math.max(145, Math.min(y, height - tooltip.offsetHeight - 70)) + 'px';
  }

  function hitSchool(x, y) {
    if (!terrain || !school || phase !== 'ready') {
      return false;
    }

    const rect = canvas.getBoundingClientRect();

    pointer.set(
      (x - rect.left) / rect.width * 2 - 1,
      -(y - rect.top) / rect.height * 2 + 1
    );

    raycaster.setFromCamera(pointer, camera);

    const hits = raycaster.intersectObjects(
      [body, terrain],
      true
    );

    return hits.length > 0 && hits[0].object === body;
  }

  // 회전 드래그와 클릭 구분
  const active = new Set();
  let gesture = null;

  canvas.addEventListener('pointerdown', event => {
    active.add(event.pointerId);

    if (active.size === 1 && event.button === 0) {
      gesture = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        moved: false
      };
    } else if (gesture) {
      gesture.moved = true;
    }
  });

  window.addEventListener('pointermove', event => {
    if (
      gesture &&
      event.pointerId === gesture.id &&
      Math.hypot(
        event.clientX - gesture.x,
        event.clientY - gesture.y
      ) > 6
    ) {
      gesture.moved = true;
    }
  });

  window.addEventListener('pointerup', event => {
    active.delete(event.pointerId);

    if (!gesture || event.pointerId !== gesture.id) {
      return;
    }

    const tap = gesture;
    gesture = null;

    const rect = canvas.getBoundingClientRect();

    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    ) {
      return;
    }

    if (
      !tap.moved &&
      hitSchool(event.clientX, event.clientY)
    ) {
      dissolve();
    }
  });

  window.addEventListener('pointercancel', event => {
    active.delete(event.pointerId);
    gesture = null;
  });

  // Native video is layered between the terrain canvas and a transparent school canvas.
  // Video pixels never enter WebGL, so local file:// playback remains supported.
  let foregroundRenderer = null;
  let foregroundCanvas = null;
  function ensureForegroundRenderer(){
    if(foregroundRenderer)return;
    const layer=document.createElement('canvas');layer.id='school-foreground';
    layer.setAttribute('aria-hidden','true');
    const overlay=new THREE.WebGLRenderer({canvas:layer,antialias:true,alpha:true});
    overlay.setClearColor(0x000000,0);
    overlay.setPixelRatio(Math.min(devicePixelRatio,2));
    overlay.outputEncoding=THREE.sRGBEncoding;
    overlay.setSize(Math.max(stage.clientWidth,1),Math.max(stage.clientHeight,1),false);
    stage.appendChild(layer);foregroundCanvas=layer;foregroundRenderer=overlay;
  }
  function renderMemoryScene(){
    const active=Boolean(window.schoolMemory?.getState()?.active);
    if(!active){
      if(foregroundCanvas)foregroundCanvas.hidden=true;
      renderer.render(scene,camera);return;
    }
    try{ensureForegroundRenderer();}catch(_){
      // Keep the native footage visible even if another WebGL context is unavailable.
      renderer.render(scene,camera);return;
    }
    foregroundCanvas.hidden=false;
    const schoolWasVisible=school?.visible,terrainWasVisible=terrain?.visible;
    if(school)school.visible=false;
    renderer.render(scene,camera);
    if(school)school.visible=schoolWasVisible;
    if(terrain)terrain.visible=false;
    foregroundRenderer.render(scene,camera);
    if(terrain)terrain.visible=terrainWasVisible;
  }

  function resize() {
    const width = Math.max(stage.clientWidth, 1);
    const height = Math.max(stage.clientHeight, 1);
    renderer.setSize(width, height, false);
    if(foregroundRenderer)foregroundRenderer.setSize(width,height,false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
  resize();

  new THREE.GLTFLoader().parse(
    modelBuffer,
    '',
    gltf => {
      terrain = gltf.scene;
      scene.add(terrain);

      const sphere = new THREE.Box3()
        .setFromObject(terrain)
        .getBoundingSphere(new THREE.Sphere());

      const center = sphere.center;
      const radius = sphere.radius;

      const vertical = THREE.MathUtils.degToRad(camera.fov);

      // 레퍼런스처럼 지형이 화면 아래로 이어지는 확대된 시작 시점.
      const INITIAL_ZOOM = 0.52;
      const isMobile = stage.clientWidth < 700;
      const distance = radius / Math.sin(vertical / 2) * (isMobile ? 0.68 : INITIAL_ZOOM);
      const viewDirection = new THREE.Vector3(1.35, -0.85, 1.1).normalize();
      const target = new THREE.Vector3().fromArray(FIXED.position);
      target.z += FIXED.lift + FIXED.size * 0.3;
      if (!isMobile) {
        // Preserve the reference angle and zoom; pan the terrain slightly right.
        const panel=document.querySelector('.intro-panel');
        const panelWidth=panel?panel.getBoundingClientRect().width:0;
        const panelShare=Math.min(.5,panelWidth/Math.max(stage.clientWidth,1));
        const right=new THREE.Vector3().crossVectors(camera.up,viewDirection).normalize();
        const horizontalFrame=panelShare-0.08; // Move the image 4% of viewport width to the right.
        target.addScaledVector(right,distance*Math.tan(vertical/2)*camera.aspect*horizontalFrame);
      }
      camera.position.copy(target).addScaledVector(viewDirection, distance);
      camera.near = Math.max(radius / 1000, 0.01);
      camera.far = radius * 100;
      camera.updateProjectionMatrix();
      controls.target.copy(target);
      controls.minDistance = radius * 0.2;
      controls.maxDistance = radius * 15;
      controls.update();

      makeSchool();

      canvas.style.cursor = 'grab';
      renderMemoryScene();

      stage.classList.add('ready');
      updateHint();
      window.dispatchEvent(new Event('main-scene-ready'));

      status.textContent =
        '3D 자료를 불러왔습니다. 분홍색 건물을 클릭하면 흩어집니다.';
    },
    () => {
      fail(
        '3D 자료를 해석하지 못했습니다. model-data.js 파일을 확인해 주세요.'
      );
    }
  );

  function animate() {
    requestAnimationFrame(animate);

    if (startedAt !== null) {
      time.value = (performance.now() - startedAt) / 1800;

      if (time.value >= 2.7) {
        finish();
      }
    }

    controls.update();
    renderMemoryScene();
    updateHint();
  }

  animate();
})();