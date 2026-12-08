/**
 * dashboard-auth.js
 * Dashboard-specific auth: overrides checkLogin to also set currentUser.
 */
function checkLogin() {
    const token = localStorage.getItem('auth_token');
    const userId = localStorage.getItem('user_id');
    
    if (!token || !userId) {
        try {
            if (window.location.search.includes('checkin=')) {
                sessionStorage.setItem('routario_post_login_url', window.location.pathname + window.location.search + window.location.hash);
            }
        } catch (_) {}
        window.location.href = 'login.html';
    } else {
        currentUser = { id: userId };
    }
}


