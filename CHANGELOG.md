# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/); versionado [SemVer](https://semver.org/lang/es/).

## [1.2.1] — 2026-12-14

### Corregido
- Monitores grandes (27"–32" QHD/4K): la interfaz se escala para conservar las proporciones del diseño de referencia (1920 px) en vez de quedar diminuta y con las gráficas desproporcionadas.
- Las gráficas se vuelven a medir al mover la ventana entre pantallas con distinta densidad de píxeles (p. ej. del portátil Retina a un monitor externo).

## [1.2.0] — 2026-12-10

### Añadido
- Fuentes multimedia: imagen (64×48 RGB), clip (8 fotogramas 40×30) y nota de voz (2,5 s, 8 kHz ley µ), desde archivo, cámara/micrófono o ejemplo integrado; reconstrucción progresiva en el receptor con PSNR/SNR.
- Cámara lenta (hasta ×0,01) con barrido tipo osciloscopio.
- 21 escenarios de sistemas reales (GSM, 4G LTE, 5G NR FR1/mmWave, NB-IoT, Wi-Fi 6/7, BLE, Zigbee, NFC, Starlink, GEO Ka, espacio profundo, DVB-T2, backhaul, ADS-B, radio aeronáutica/marítima/HF) agrupados por categorías.

## [1.1.0] — 2026-12-10

### Añadido
- Interfaz **Básica / Avanzada** (conmutador en la cabecera, tecla `B`); la básica es la predeterminada e incluye explicaciones en pantalla.
- Autoría visible en la cabecera y en la ayuda; vídeo demo en YouTube.

## [1.0.0] — 2026-12-10

### Añadido
- Motor DSP en Rust → WebAssembly (sin dependencias) con simulación TX → canal → RX por ráfagas.
- 19 modulaciones digitales: OOK, 4/8-ASK, BPSK, QPSK, 8/16-PSK, 16…4096-QAM, 16/32-APSK, 2/4/8-FSK.
- Fuentes texto / PRBS-15 / PCM (ley µ, aliasing); Huffman; Hamming (7,4), repetición, convolucional K=7 + Viterbi; entrelazado.
- Canal: AWGN, balance de enlace de Friis, ruido impulsivo, Rayleigh/Rice, multitrayecto, limitación de banda, interferencias, CFO, ruido de fase, deriva de reloj.
- Receptor: filtro adaptado, AGC, Gardner, preámbulo + AFC + PLL, pilotos con interpolación, ecualizador LMS, ADC.
- Modo analógico: AM, DSB-SC, SSB, FM, PM con detección coherente (PLL/Costas) y audio.
- Interfaz de pantalla única con diagrama de bloques, sondas, constelaciones, ojo, espectro, BER, plano de Shannon y balance de enlace; 22 escenarios; barrido BER; URL compartible.
- CI con tests de validación frente a la teoría y despliegue en GitHub Pages.
