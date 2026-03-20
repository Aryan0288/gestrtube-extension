async function requestCamera() {
    const successDiv = document.getElementById('success');
    const requestBtn = document.getElementById('requestBtn');
    const preview = document.createElement('video');
    preview.style.width = '100%';
    preview.style.maxWidth = '400px';
    preview.style.marginTop = '20px';
    preview.style.borderRadius = '12px';
    preview.autoplay = true;
    preview.playsInline = true;

    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        preview.srcObject = stream;
        document.querySelector('.card').appendChild(preview);

        requestBtn.style.display = 'none';
        successDiv.style.display = 'block';

        console.log('Setup: Camera test successful');
    } catch (e) {
        alert('Error: ' + e.message);
    }
}

document.getElementById('requestBtn').addEventListener('click', requestCamera);
