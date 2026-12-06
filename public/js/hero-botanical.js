
  (() => {
    const composition = document.querySelector('.hero-botanical-composition');
    if (!composition) return;

    const originalImage = composition.querySelector('.hero-botanical-original');
    const baseCanvas = composition.querySelector('.hero-botanical-canvas');

    const cleanTransparentEdges = (context, width, height) => {
      const frame = context.getImageData(0, 0, width, height);
      const pixels = frame.data;

      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset + 3] >= 16) continue;
        pixels[offset] = 0;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 0;
        pixels[offset + 3] = 0;
      }

      context.putImageData(frame, 0, 0);
    };

    const renderBotanicalComposition = () => {
      if (!originalImage?.naturalWidth || !baseCanvas) return false;

      const width = originalImage.naturalWidth;
      const height = originalImage.naturalHeight;
      baseCanvas.width = width;
      baseCanvas.height = height;
      baseCanvas.style.aspectRatio = `${width} / ${height}`;

      const context = baseCanvas.getContext('2d', { willReadFrequently: true });
      context.clearRect(0, 0, width, height);
      context.drawImage(originalImage, 0, 0, width, height);
      cleanTransparentEdges(context, width, height);
      return true;
    };

    const showBotanicalArtwork = () => {
      if (!originalImage?.naturalWidth) return;
      originalImage.style.display = 'none';

      try {
        if (renderBotanicalComposition() && baseCanvas) {
          baseCanvas.style.display = 'block';
        }
      } catch (error) {
        showFallbackArtwork();
      }
    };

    const showFallbackArtwork = () => {
      if (originalImage?.naturalWidth) {
        originalImage.style.display = 'block';
        originalImage.style.opacity = '.92';
      }
      if (baseCanvas) baseCanvas.style.display = 'none';
    };

    originalImage?.addEventListener('load', showBotanicalArtwork, { once: true });
    originalImage?.addEventListener('error', showFallbackArtwork, { once: true });
    if (originalImage?.complete && originalImage.getAttribute('src')) {
      originalImage.naturalWidth ? showBotanicalArtwork() : showFallbackArtwork();
    }

  })();
