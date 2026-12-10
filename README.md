<div align="center">

# 〰 ShannonLab

**Simulador visual de sistemas de telecomunicación analógicos y digitales, de extremo a extremo.**
Motor DSP en **Rust → WebAssembly**, interfaz en Canvas. Todo en una sola pantalla: **transmisor · canal · receptor**.

[![Demo en vivo](https://img.shields.io/badge/demo-juaquicar.github.io%2Ftransmision__simulator-00e5ff?style=for-the-badge)](https://juaquicar.github.io/transmision_simulator/)
[![CI](https://github.com/juaquicar/transmision_simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/juaquicar/transmision_simulator/actions/workflows/ci.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/License-MIT_OR_Apache--2.0-blue.svg)](#licencia)
![Rust](https://img.shields.io/badge/Rust-WebAssembly-orange?logo=rust)
![Sin dependencias](https://img.shields.io/badge/runtime_deps-0-success)

**▶ [Abrir el simulador](https://juaquicar.github.io/transmision_simulator/)** · 🎬 [Vídeo en YouTube](https://youtu.be/ZxTTAcqdZ5k)

Creado por **Juanma Quijada**, ingeniero de telecomunicación. · [English summary](#english-summary)

![ShannonLab — 64-QAM](docs/screenshot-digital.png)

</div>

---

## ¿Qué es?

ShannonLab es un laboratorio de comunicaciones pensado por y para ingenieros de telecomunicación. Modela una cadena completa —**fuente → codificación de fuente → codificación de canal → entrelazado → mapper → conformador → DAC → PA → canal → ADC → filtro adaptado → sincronismo → AGC → ecualizador → decisor → decodificación → destino**— y muestra en tiempo real lo que ocurre en cada punto:

- **Transmisor (izquierda)**: entrada de texto libre, PRBS-15 o PCM; constelación transmitida; I/Q en banda base tras el conformador; tabla de codificación de fuente (ASCII / Huffman con entropía).
- **Canal (centro)**: osciloscopio paso banda TX vs RX, analizador de espectro en dBm/Hz con suelo de ruido, SNR en banda, |H(f)| y ancho de banda ocupado; **sonda** que puedes colocar en cualquier punto del diagrama de bloques.
- **Receptor (derecha)**: constelación recibida con mapa de calor con persistencia, diagrama de ojo, texto decodificado con errores resaltados, y todas las métricas (Eb/N0, Es/N0, SNR, MER, EVM, BER bruta / tras FEC / teórica, SER, CFO estimado, estado del PLL, error de temporización…).
- **Pie**: curva BER vs Eb/N0 (teoría AWGN, Rayleigh, medidas, límite de Shannon), plano de eficiencia espectral de Shannon, teoría de la información (entropía, longitud media, tasa de código, capacidad C = B·log2(1+S/N), distancia a Shannon) y balance de enlace gráfico.

Cada número que aparece en pantalla se **mide sobre las muestras simuladas**, no se fabrica: la BER sale de contar bits erróneos, la MER de los símbolos recibidos y la SNR de salida analógica de comparar m(t) con m̂(t).

## Funcionalidades

### Modo digital
| Bloque | Opciones |
|---|---|
| Fuente | Texto libre (UTF-8), **🖼 imagen**, **🎞 clip de vídeo** y **🎙 nota de voz** (desde archivo, cámara o micrófono; enviados sin comprimir para ver/oír cada error de bit), PRBS-15, **PCM** (muestreo + cuantificación uniforme o **ley µ**, reconstrucción sinc, demostración de **aliasing**) |
| Codificación de fuente | ASCII 8 bits, **Huffman** (entropía H(X), longitud media L̄, eficiencia) |
| Codificación de canal | Sin FEC, Repetición (3,1), **Hamming (7,4)**, **Convolucional K=7 (171,133) r=½ + Viterbi**; entrelazador de bloque |
| Modulaciones | **OOK, 4-ASK, 8-ASK, BPSK, QPSK, 8-PSK, 16-PSK, 16/32/64/128/256/1024/4096-QAM** (incluidas QAM en cruz), **16/32-APSK** (DVB-S2), **2/4/8-FSK** (CPFSK, índice h ajustable), mapeo Gray, PSK diferencial |
| Conformado | NRZ, coseno alzado, **raíz de coseno alzado** con roll-off α |
| RF | Frecuencia portadora, potencia Tx, DAC con N bits, **PA no lineal** (Rapp, back-off IBO) |
| Canal | **AWGN**, balance de enlace por **Friis** (distancia, ganancias, figura de ruido) o Eb/N0 directo, **ruido impulsivo**, **Rayleigh/Rice** (Jakes, Doppler), **multitrayecto** de 2 rayos, ancho de banda limitado, **interferencia** CW o de canal adyacente, **CFO**, offset de fase, **ruido de fase**, offset de temporización y **deriva de reloj (ppm)** |
| Receptor | ADC con N bits, filtro adaptado, AGC, **sincronismo de símbolo** (ideal / ninguno / preámbulo + **Gardner**), **sincronismo de portadora** (ideal / ninguno / preámbulo + AFC + **PLL decision-directed** / **pilotos con interpolación**), **ecualizador LMS** (15 coeficientes, entrenado con preámbulo), detector no coherente para FSK |

### Modo analógico
**AM** (índice µ, sobremodulación), **DSB-SC**, **SSB-USB/LSB** (transformada de Hilbert), **FM** (desviación, regla de Carson, efecto umbral) y **PM**. Detección por envolvente o coherente con **PLL / lazo de Costas**, filtro FI, SNR de salida medida frente a la teórica con figura de mérito, y **audio** de la señal demodulada (voz sintética, tonos, cuadrada, diente de sierra).

### Escenarios (43)
- **🎓 Didácticos**: Wi-Fi 64-QAM + FEC, DVB-S2 con PA saturado, 32-APSK, PCM G.711, aliasing, Rayleigh, multitrayecto + ecualizador, sin sincronismo vs recuperación, canal adyacente, ruido impulsivo + Viterbi, Huffman, 2-FSK, 4096-QAM, balance de enlace y seis analógicos.
- **📱 Móvil (2G → 5G)**: GSM 900, 4G LTE urbano y borde de celda, 5G NR FR1 256-QAM, 5G mmWave 28 GHz, 5G en tren a 300 km/h, NB-IoT.
- **📶 Wi-Fi y corto alcance**: Wi-Fi 6 (1024-QAM), Wi-Fi 7 (4096-QAM), Bluetooth LE con interferencia Wi-Fi, Zigbee, NFC/RFID.
- **🛰 Satélite y espacio**: Starlink LEO Ku, GEO Ka con lluvia, espacio profundo tipo Voyager.
- **📡 Difusión y radioenlaces**: DVB-T2 con eco SFN, backhaul 4096-QAM a 18 GHz, ADS-B.
- **📻 Analógico real**: VHF aeronáutica AM, VHF marítima FM, HF SSB de radioaficionado.

> Los sistemas OFDM (LTE, 5G NR, Wi-Fi, DVB-T2) se modelan como el enlace de una subportadora equivalente: misma modulación, banda, Doppler, codificación y balance de enlace, sin la capa OFDM.

### Otras utilidades
- **Cámara lenta**: el control de velocidad baja hasta ×0,01; el osciloscopio dibuja la onda poco a poco como un haz.
- **Interfaz Básica / Avanzada** (tecla `B`): la básica muestra solo lo esencial —mensaje, modulación, FEC, Eb/N0, desvanecimiento, interferencia, constelaciones, BER y texto recibido— con explicaciones en pantalla; la avanzada abre toda la cadena (sincronismo, ecualizador, PA, ADC/DAC, balance de enlace, sonda, ojo, plano de Shannon…).
- **Barrido BER automático**: recorre Eb/N0 y dibuja los puntos medidos sobre la curva teórica.
- **Compartir**: la URL codifica todos los parámetros (botón 🔗).
- **Atajos**: `Espacio` pausa, `S` paso a paso, `R` reinicia estadísticas, `D`/`A` modo digital/analógico, `B` básico/avanzado, `Esc` cierra la ayuda.

| | |
|---|---|
| ![Rayleigh](docs/screenshot-rayleigh.png) | ![FM/DSB](docs/screenshot-analog.png) |
| QPSK en Rayleigh con estimación de canal por pilotos | DSB-SC con lazo de Costas, audio demodulado |

## 🎬 Vídeo

[![Vídeo demo de ShannonLab](https://img.youtube.com/vi/ZxTTAcqdZ5k/maxresdefault.jpg)](https://youtu.be/ZxTTAcqdZ5k)

Recorrido por la herramienta en YouTube: **https://youtu.be/ZxTTAcqdZ5k** (también descargable en la [release v1.0.0](https://github.com/juaquicar/transmision_simulator/releases/tag/v1.0.0)).

## Validación

El motor se contrasta automáticamente con la teoría (`cargo test`):

- **BER en AWGN** de BPSK, QPSK, 8-PSK, 16/64-QAM, 16-APSK, 4-ASK frente a la expresión analítica (cota de unión con espectro de distancias), con sincronismo ideal **y estimado**.
- **M-FSK no coherente** frente a la fórmula cerrada.
- Recuperación de **CFO + deriva de reloj** con Gardner y PLL.
- Convergencia del **ecualizador LMS** en multitrayecto.
- Ida y vuelta de **texto con FEC** (Hamming, convolucional + Viterbi, entrelazado), Huffman.
- **SNR de salida analógica** de AM/DSB/SSB/FM/PM dentro de ±0,6 dB de la teoría.

## Arquitectura

```
engine/            Motor DSP en Rust (sin dependencias, sin wasm-bindgen)
  src/dsp.rs       Complejos, FFT, filtros (RRC/RC/Blackman/Hilbert), interpolación, Welch, erfc
  src/modem.rs     Constelaciones (Gray, QAM en cruz, APSK), decisión, BER teórica AWGN/Rayleigh
  src/coding.rs    Huffman, Hamming, convolucional + Viterbi, entrelazador, PRBS-15
  src/params.rs    Tabla de parámetros / métricas / buffers compartidos con JS
  src/lib.rs       Simulación por ráfagas: TX → canal → RX, sincronismo, PCM, analógico, exports FFI
tools/gen_consts.py  Genera web/js/consts.js a partir de params.rs
web/               Sitio estático (HTML + CSS + módulos ES, sin frameworks)
  js/engine.js     Envoltorio WASM (memoria compartida Float64Array)
  js/plots.js      Todas las vistas en Canvas
  js/controls.js   Paneles de parámetros declarativos
  js/chain.js      Diagrama de bloques SVG con sondas
  js/app.js        Bucle principal, escenarios, barrido BER, audio
```

- Modelo en **banda base compleja equivalente**; las vistas paso banda se sintetizan a escala para que se vea la portadora.
- Trama digital: guarda + **preámbulo de 64 símbolos** + 480 símbolos de datos (con pilotos opcionales cada 16) + cola.
- El WASM exporta funciones `extern "C"` y comparte memoria con JS mediante vistas tipadas: **~200 KB**, cero imports, ~2 ms por trama.

## Compilar y ejecutar en local

Requisitos: Rust estable con el target `wasm32-unknown-unknown` y Python 3.

```bash
rustup target add wasm32-unknown-unknown
./build.sh                         # genera web/shannonlab.wasm
python3 -m http.server -d web 8080 # abre http://localhost:8080
cargo test --release --manifest-path engine/Cargo.toml
```

`wasm-opt` (binaryen) se usa automáticamente si está instalado.

## Contribuir

¡Bienvenidas nuevas modulaciones (OFDM, CPM, MSK/GMSK…), modelos de canal, vistas y escenarios! Lee [CONTRIBUTING.md](CONTRIBUTING.md) y el [código de conducta](CODE_OF_CONDUCT.md).

## Licencia

© 2026 Juanma Quijada y colaboradores. Doble licencia **MIT o Apache-2.0**, a tu elección — ver [LICENSE-MIT](LICENSE-MIT) y [LICENSE-APACHE](LICENSE-APACHE). Puedes usarlo, modificarlo y redistribuirlo libremente, también en clase, en cursos y en productos comerciales, conservando el aviso de copyright.

---

## English summary

**ShannonLab** is an end-to-end, highly visual simulator of analog and digital communication systems, written in **Rust compiled to WebAssembly** with a dependency-free Canvas UI. A single screen shows the **transmitter (left)**, the **channel (center)** and the **receiver (right)**:

- Free-text / PRBS / PCM sources, ASCII or Huffman source coding, repetition / Hamming(7,4) / convolutional K=7 + Viterbi FEC, interleaving.
- **OOK, ASK, BPSK…16-PSK, 16…4096-QAM, 16/32-APSK, 2/4/8-FSK**, NRZ/RC/RRC pulse shaping, DAC/ADC quantization, non-linear PA.
- Channel: AWGN or Friis link budget, impulsive noise, Rayleigh/Rician fading, two-ray multipath, band limiting, CW/adjacent-channel interference, CFO, phase noise, timing offset and clock drift.
- Receiver: matched filter, AGC, Gardner timing recovery, preamble + AFC + decision-directed PLL or pilot-aided channel estimation, LMS equalizer, received constellation heat-map, eye diagram, BER/SER/MER/EVM.
- Analog: AM, DSB-SC, SSB, FM, PM with envelope/coherent (PLL/Costas) detection, measured output SNR vs theory and live audio.
- Theory panels: BER vs Eb/N0 (AWGN, Rayleigh, Shannon limit), Shannon efficiency plane, entropy & capacity, graphical link budget, automatic BER sweep, shareable URLs.

Live demo: **https://juaquicar.github.io/transmision_simulator/** · License: **MIT OR Apache-2.0**.
