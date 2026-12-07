let model;

function loadScript(url, integrity) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.integrity = `sha384-${integrity}`;
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error('Could not load the room detector.'));
    };
    document.head.append(script);
  });
}

async function loadModel() {
  if (!window.tf) {
    await loadScript(
      'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
      'vE8hbVJ4lezako5rlvE7bY0BVzWlFhZncPlckrqNwcUQpVtgbENTgZ8TBbnPjZre',
    );
  }
  if (!window.cocoSsd) {
    await loadScript(
      'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js',
      '7qLdgfEQyO9ZQi9ArRHigK+IBto4XPk468jAqc+fnsXaZIcMAhQeLwzggRK7aESl',
    );
  }
  return window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
}

const livingSubjects = new Set([
  'person', 'bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe',
]);

export async function detectRoomItems(photo) {
  model ??= await loadModel();

  // Bound the work for high-resolution camera photos while keeping their aspect ratio.
  const scale = Math.min(1, 960 / Math.max(photo.naturalWidth, photo.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
  canvas.getContext('2d').drawImage(photo, 0, 0, canvas.width, canvas.height);

  const detections = await model.detect(canvas, 40, 0.5);
  const counts = new Map();
  for (const { class: label } of detections) {
    if (livingSubjects.has(label)) continue;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Array.from(counts, ([label, quantity]) => ({
    name: label[0].toUpperCase() + label.slice(1),
    quantity,
  }));
}
