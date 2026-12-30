const originalFetch = window.fetch.bind(window);
const readCookie = (name) => document.cookie.split('; ').find((cookie) => cookie.startsWith(`${name}=`))?.split('=').slice(1).join('=');
window.fetch = (input, options = {}) => {
    const method = (options.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(options.headers || (input instanceof Request ? input.headers : undefined));
    const csrf = readCookie('XSRF-TOKEN');
    if (csrf && !['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method)) {
        headers.set('X-XSRF-TOKEN', decodeURIComponent(csrf));
    }
    return originalFetch(input, { ...options, headers, credentials: 'same-origin' }).then((response) => {
        if (response.status === 401 && !location.pathname.startsWith('/api/auth/')) showAuthScreen();
        return response;
    });
};

// ----------------------------------------------------
// STATE MANAGEMENT
// ----------------------------------------------------
const state = {
    auth: null,
    registerMode: false,
    currentView: 'dashboard',
    profile: {
        fullName: '',
        email: '',
        phone: '',
        linkedinUrl: '',
        githubUrl: '',
        portfolioUrl: '',
        skills: '[]',
        education: '[]',
        experience: '[]',
        projects: '[]'
    },
    resumes: [],
    activeTemplate: 'ats',
    selectedTmplSource: 'profile',
    recruiter: {
        candidates: [],
        filteredCandidates: [],
        selectedIds: new Set(),
        filters: {
            skill: '',
            expMin: 0,
            degree: 'ALL',
            atsRange: 'ALL',
            shortlistedOnly: false
        },
        sortBy: 'rank-asc',
        viewMode: 'table'
    }
};

// ----------------------------------------------------
// INITIALIZATION
// ----------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
    initAuthentication();
});

function initializeWorkspace() {
    initThemeToggle();
    initRouting();
    initSearch();
    initUpload();
    initProfileActions();
    initComparisonAndCoverLetter();
    initTemplates();
    initLinkedInAnalyzer();
    initGitHubAnalyzer();
    initRecruiterDashboard();
    loadProfile();
    loadResumes();
}

function initAuthentication() {
    const form = document.getElementById('auth-form');
    document.getElementById('auth-switch').addEventListener('click', () => {
        state.registerMode = !state.registerMode;
        document.getElementById('auth-title').textContent = state.registerMode ? 'Create your account' : 'Sign in';
        document.getElementById('auth-description').textContent = state.registerMode ? 'Create a private resume workspace.' : 'Sign in to your private resume workspace.';
        document.getElementById('auth-submit').textContent = state.registerMode ? 'Create account' : 'Sign in';
        document.getElementById('auth-switch').textContent = state.registerMode ? 'Already have an account? Sign in' : 'Create an account';
        document.getElementById('auth-confirm-wrap').hidden = !state.registerMode;
        document.getElementById('auth-recruiter-wrap').hidden = true;
        document.getElementById('recruiter-switch').hidden = !state.registerMode;
        document.getElementById('auth-password').autocomplete = state.registerMode ? 'new-password' : 'current-password';
        document.getElementById('auth-error').hidden = true;
    });
    document.getElementById('recruiter-switch').addEventListener('click', () => {
        const keyField = document.getElementById('auth-recruiter-wrap');
        keyField.hidden = !keyField.hidden;
        document.getElementById('recruiter-switch').textContent = keyField.hidden ? 'Have a recruiter access key?' : 'Hide recruiter access key';
    });
    document.getElementById('btn-logout').addEventListener('click', async () => {
        await fetch('/api/auth/logout', { method: 'POST' });
        location.reload();
    });
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const email = document.getElementById('auth-email').value.trim();
        const password = document.getElementById('auth-password').value;
        const error = document.getElementById('auth-error');
        error.hidden = true;
        try {
            if (state.registerMode) {
                if (password !== document.getElementById('auth-confirm-password').value) throw new Error('Passwords do not match.');
                const registration = await fetch('/api/auth/register', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
                        email, password,
                        recruiterKey: document.getElementById('auth-recruiter-key').value || null
                    })
                });
                if (!registration.ok) throw new Error((await registration.json()).error || 'Unable to create account.');
            }
            const login = await fetch('/api/auth/login', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password })
            });
            if (!login.ok) throw new Error((await login.json()).error || 'Unable to sign in.');
            state.auth = await login.json();
            await fetch('/api/auth/csrf');
            location.reload();
        } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
        }
    });
    fetch('/api/auth/csrf').then(() => fetch('/api/auth/me')).then(async (response) => {
        if (!response.ok) throw new Error('Sign in required.');
        state.auth = await response.json();
        document.getElementById('auth-screen').hidden = true;
        initializeWorkspace();
    }).catch(showAuthScreen);
}

function showAuthScreen() {
    const screen = document.getElementById('auth-screen');
    if (screen) screen.hidden = false;
}

// ----------------------------------------------------
// VIEW ROUTING
// ----------------------------------------------------
function initRouting() {
    const navItems = document.querySelectorAll('.nav-item');
    const views = document.querySelectorAll('.content-view');

    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const targetView = item.getAttribute('data-view');
            
            // Update active menu link
            navItems.forEach(n => n.classList.remove('active'));
            item.classList.add('active');
            
            // Switch view panel
            views.forEach(v => v.classList.remove('active'));
            const activePanel = document.getElementById(`view-${targetView}`);
            if (activePanel) {
                activePanel.classList.add('active');
                state.currentView = targetView;
            }

            // Custom tab actions
            if (targetView === 'resumes' || targetView === 'compare' || targetView === 'cover-letter' || targetView === 'templates') {
                loadResumes();
                if (targetView === 'templates') renderTemplatePreview();
            } else if (targetView === 'profile') {
                loadProfile();
            } else if (targetView === 'linkedin') {
                autoFillLinkedInForm(false);
            } else if (targetView === 'github') {
                autoFillGitHubForm(false);
            } else if (targetView === 'recruiter') {
                loadRecruiterCandidates();
            }
        });
    });

    // Handle "View All" link on dashboard
    document.getElementById('link-view-all-resumes').addEventListener('click', (e) => {
        e.preventDefault();
        const resumesMenu = document.querySelector('.nav-item[data-view="resumes"]');
        if (resumesMenu) resumesMenu.click();
    });
}

// ----------------------------------------------------
// SEARCH FUNCTIONALITY
// ----------------------------------------------------
function initSearch() {
    const searchInput = document.getElementById('top-search-input');
    if (!searchInput) return;

    searchInput.addEventListener('input', (e) => {
        const query = e.target.value.trim().toLowerCase();
        updateResumesUI(query);
    });
}

// ----------------------------------------------------
// DATA FETCHING: PROFILE & HISTORY
// ----------------------------------------------------
async function loadProfile() {
    try {
        const response = await fetch('/api/profile');
        if (!response.ok) throw new Error('Failed to load profile');
        const data = await response.json();
        
        state.profile = data;
        updateProfileUI();
        updateStats();
    } catch (err) {
        console.error(err);
        showNotification('Error loading career profile details.', 'danger');
    }
}

async function loadResumes() {
    try {
        const response = await fetch('/api/resumes/history');
        if (!response.ok) throw new Error('Failed to load history');
        const data = await response.json();
        
        state.resumes = data;
        const searchInput = document.getElementById('top-search-input');
        const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
        updateResumesUI(query);
        populateDropdowns();
        updateStats();
    } catch (err) {
        console.error(err);
        showNotification('Error loading resume history.', 'danger');
    }
}

// ----------------------------------------------------
// PROFILE UI & BINDING
// ----------------------------------------------------
function updateProfileUI() {
    const prof = state.profile || {};

    const fullName = prof.fullName || state.auth?.email || 'Account';
    const firstName = fullName.split(' ')[0];
    const welcomeNameEl = document.getElementById('welcome-name');
    if (welcomeNameEl) welcomeNameEl.textContent = firstName || 'Guest User';

    const userDisplayNameEl = document.getElementById('user-display-name');
    if (userDisplayNameEl) userDisplayNameEl.textContent = fullName;
    const accountEmail = state.auth?.email || '';
    const statusEmail = document.getElementById('status-user-email');
    if (statusEmail) statusEmail.textContent = accountEmail;
    const initials = fullName.charAt(0).toUpperCase();
    ['status-avatar', 'header-avatar'].forEach((id) => {
        const element = document.getElementById(id);
        if (element) element.textContent = initials;
    });
    const recruiterLink = document.querySelector('.nav-item[data-view="recruiter"]');
    if (recruiterLink) {
        const canRecruit = state.auth?.role === 'ROLE_RECRUITER';
        recruiterLink.style.display = canRecruit ? '' : 'none';
        if (recruiterLink.previousElementSibling?.classList.contains('nav-section-label')) {
            recruiterLink.previousElementSibling.style.display = canRecruit ? '' : 'none';
        }
    }

    // Form inputs
    const profName = document.getElementById('prof-name');
    if (profName) profName.value = prof.fullName || '';
    const profEmail = document.getElementById('prof-email');
    if (profEmail) profEmail.value = prof.email || '';
    const profPhone = document.getElementById('prof-phone');
    if (profPhone) profPhone.value = prof.phone || '';
    const profLinkedin = document.getElementById('prof-linkedin');
    if (profLinkedin) profLinkedin.value = prof.linkedinUrl || '';
    const profGithub = document.getElementById('prof-github');
    if (profGithub) profGithub.value = prof.githubUrl || '';
    const profPortfolio = document.getElementById('prof-portfolio');
    if (profPortfolio) profPortfolio.value = prof.portfolioUrl || '';

    // Render list sections
    renderSkillsTags();
    renderEducationCards();
    renderExperienceCards();
    renderProjectsCards();
}

function parseJsonField(field) {
    if (!field) return [];
    try {
        return typeof field === 'string' ? JSON.parse(field) : field;
    } catch (e) {
        return [];
    }
}

// Render dynamic Lists in profile page
function renderSkillsTags() {
    const container = document.getElementById('profile-skills-container');
    container.innerHTML = '';
    const skills = parseJsonField(state.profile.skills);
    
    if (skills.length === 0) {
        container.innerHTML = '<p class="text-muted text-center py-2 w-100">No skills listed. Upload a resume or add some manually!</p>';
        return;
    }

    skills.forEach((skill, idx) => {
        const tag = document.createElement('span');
        tag.className = 'skill-tag';
        tag.innerHTML = `
            ${escapeHtml(skill)}
            <button class="btn-remove-skill" onclick="removeSkill(${idx})">
                <i class="fa-solid fa-xmark"></i>
            </button>
        `;
        container.appendChild(tag);
    });
}

function renderEducationCards() {
    const container = document.getElementById('profile-education-container');
    container.innerHTML = '';
    const edus = parseJsonField(state.profile.education);

    if (edus.length === 0) {
        container.innerHTML = '<div class="empty-state py-3"><i class="fa-solid fa-graduation-cap"></i><p>No education details listed.</p></div>';
        return;
    }

    edus.forEach((edu, idx) => {
        const card = document.createElement('div');
        card.className = 'profile-card-item';
        card.innerHTML = `
            <button class="item-delete-btn" onclick="removeEdu(${idx})"><i class="fa-solid fa-trash-can"></i></button>
            <h4>${escapeHtml(edu.degree || 'Degree Not Specified')}</h4>
            <h5>${escapeHtml(edu.institution || 'Institution Not Specified')}</h5>
            <div class="item-dates">
                <i class="fa-solid fa-calendar-days"></i> 
                <span>${escapeHtml(edu.fieldOfStudy || '')} ${edu.endDate ? '| Graduated ' + escapeHtml(edu.endDate) : ''}</span>
            </div>
            ${edu.gpa ? `<p>GPA: ${escapeHtml(edu.gpa)}</p>` : ''}
        `;
        container.appendChild(card);
    });
}

function renderExperienceCards() {
    const container = document.getElementById('profile-experience-container');
    container.innerHTML = '';
    const exps = parseJsonField(state.profile.experience);

    if (exps.length === 0) {
        container.innerHTML = '<div class="empty-state py-3"><i class="fa-solid fa-briefcase"></i><p>No work experience details listed.</p></div>';
        return;
    }

    exps.forEach((exp, idx) => {
        const card = document.createElement('div');
        card.className = 'profile-card-item';
        
        let bulletsHtml = '';
        const responsibilities = parseJsonField(exp.responsibilities);
        if (responsibilities && responsibilities.length > 0) {
            bulletsHtml = '<ul>';
            responsibilities.forEach(bullet => {
                bulletsHtml += `<li>${escapeHtml(bullet)}</li>`;
            });
            bulletsHtml += '</ul>';
        }

        card.innerHTML = `
            <button class="item-delete-btn" onclick="removeExp(${idx})"><i class="fa-solid fa-trash-can"></i></button>
            <h4>${escapeHtml(exp.jobTitle || 'Job Title')}</h4>
            <h5>${escapeHtml(exp.company || 'Company')}</h5>
            <div class="item-dates">
                <i class="fa-solid fa-calendar-days"></i> 
                <span>${escapeHtml(exp.startDate || '')} - ${escapeHtml(exp.endDate || 'Present')}</span>
            </div>
            ${bulletsHtml}
        `;
        container.appendChild(card);
    });
}

function renderProjectsCards() {
    const container = document.getElementById('profile-projects-container');
    container.innerHTML = '';
    const projs = parseJsonField(state.profile.projects);

    if (projs.length === 0) {
        container.innerHTML = '<div class="empty-state py-3"><i class="fa-solid fa-diagram-project"></i><p>No project details listed.</p></div>';
        return;
    }

    projs.forEach((proj, idx) => {
        const card = document.createElement('div');
        card.className = 'profile-card-item';

        let techTags = '';
        const technologies = parseJsonField(proj.technologies);
        if (technologies && technologies.length > 0) {
            techTags = '<div class="report-skills-tags mt-2">';
            technologies.forEach(tech => {
                techTags += `<span class="report-skill">${escapeHtml(tech)}</span>`;
            });
            techTags += '</div>';
        }

        card.innerHTML = `
            <button class="item-delete-btn" onclick="removeProject(${idx})"><i class="fa-solid fa-trash-can"></i></button>
            <h4>${escapeHtml(proj.title || 'Project Title')}</h4>
            <p>${escapeHtml(proj.description || 'No description provided.')}</p>
            ${techTags}
        `;
        container.appendChild(card);
    });
}

// Stats & Completion Calculator
function updateStats() {
    if (!state.resumes) state.resumes = [];
    const total = state.resumes.length;
    const parsed = state.resumes.filter(r => r.parseStatus === 'SUCCESS').length;
    
    const statTotal = document.getElementById('stat-total-resumes');
    if (statTotal) statTotal.textContent = total;
    
    const statParsed = document.getElementById('stat-parsed-ok');
    if (statParsed) statParsed.textContent = parsed;

    // Calculate profile completeness
    const prof = state.profile || {};
    let fields = 0;
    let filled = 0;

    const basicFields = [prof.fullName, prof.email, prof.phone, prof.linkedinUrl, prof.githubUrl, prof.portfolioUrl];
    fields += basicFields.length;
    basicFields.forEach(f => { if (f && f.trim() !== '') filled++; });

    const skills = parseJsonField(prof.skills);
    fields += 1; if (skills.length > 0) filled++;

    const edu = parseJsonField(prof.education);
    fields += 1; if (edu.length > 0) filled++;

    const exp = parseJsonField(prof.experience);
    fields += 1; if (exp.length > 0) filled++;

    const proj = parseJsonField(prof.projects);
    fields += 1; if (proj.length > 0) filled++;

    const percentage = Math.round((filled / fields) * 100);
    const statComp = document.getElementById('stat-profile-comp');
    if (statComp) statComp.textContent = `${percentage}%`;

    // Dynamic ATS rating based on completeness and parsed values
    let atsRating = '--';
    if (parsed > 0) {
        // Base score starts at 55
        let base = 55;
        if (skills.length > 5) base += 10;
        else if (skills.length > 0) base += 5;
        
        if (exp.length > 0) base += 15;
        if (edu.length > 0) base += 10;
        if (proj.length > 0) base += 10;

        // Cap at 95 for mock offline checker
        atsRating = Math.min(base, 95);
    }
    const statAts = document.getElementById('stat-ats-score');
    if (statAts) statAts.textContent = atsRating;
}

// ----------------------------------------------------
// RESUME HISTORY UI RENDERING
// ----------------------------------------------------
function updateResumesUI(filterQuery = '') {
    const recentContainer = document.getElementById('recent-resumes-list');
    const tableBody = document.getElementById('resumes-table-body');

    const cleanQuery = (filterQuery || '').trim().toLowerCase();

    // Helper to check if resume matches query
    const matchesQuery = (resume) => {
        if (!cleanQuery) return true;
        if (resume.fileName && resume.fileName.toLowerCase().includes(cleanQuery)) return true;
        if (resume.parseStatus && resume.parseStatus.toLowerCase().includes(cleanQuery)) return true;
        if (resume.parsedContent && resume.parsedContent.toLowerCase().includes(cleanQuery)) return true;
        return false;
    };

    const filteredResumes = state.resumes.filter(matchesQuery);

    // 1. Dashboard View (Recent 3 Resumes matching filter)
    if (recentContainer) {
        recentContainer.innerHTML = '';
        const recents = filteredResumes.slice(0, 3);
        
        if (recents.length === 0) {
            recentContainer.innerHTML = `
                <div class="empty-state">
                    <i class="fa-solid fa-folder-open"></i>
                    <p>${cleanQuery ? 'No matching resumes found.' : 'No resumes uploaded yet.'}</p>
                </div>`;
        } else {
            recents.forEach(resume => {
                const item = document.createElement('div');
                item.className = 'recent-item';
                
                const fileIcon = getFileIconClass(resume.fileType);
                const statusClass = resume.parseStatus.toLowerCase();
                const uploadTimeStr = formatDate(resume.uploadDate);

                item.innerHTML = `
                    <div class="item-left">
                        <i class="${fileIcon} item-icon"></i>
                        <div class="item-meta">
                            <h5>${escapeHtml(resume.fileName)}</h5>
                            <p>${uploadTimeStr} | ${(resume.fileSize / 1024).toFixed(1)} KB</p>
                        </div>
                    </div>
                    <div class="item-right">
                        <span class="status-badge ${statusClass}">${resume.parseStatus}</span>
                        <button class="btn btn-sm btn-outline" onclick="viewResumeDetails(${resume.id})">Report</button>
                    </div>
                `;
                recentContainer.appendChild(item);
            });
        }
    }

    // 2. Full History View Table (matching filter)
    if (tableBody) {
        tableBody.innerHTML = '';
        if (filteredResumes.length === 0) {
            tableBody.innerHTML = `
                <tr>
                    <td colspan="6" class="text-center py-5">
                        <i class="fa-solid fa-folder-open" style="font-size: 2rem; opacity: 0.3; display: block; margin-bottom: 0.5rem;"></i>
                        ${cleanQuery ? 'No resumes match your search query "' + escapeHtml(cleanQuery) + '".' : 'No resumes found. Go to the dashboard to upload your first resume!'}
                    </td>
                </tr>`;
        } else {
            // Compute version numbers based on chronological order (oldest = v1.0, newest = vN.0)
            // state.resumes is ordered by uploadDate DESC, so length - index gives chronological version
            filteredResumes.forEach((resume, idx) => {
                const tr = document.createElement('tr');
                const fileIcon = getFileIconClass(resume.fileType);
                const statusClass = resume.parseStatus.toLowerCase();
                
                // Version tag computation
                const totalCount = state.resumes.length;
                const originalIndex = state.resumes.findIndex(r => r.id === resume.id);
                const versionNum = originalIndex !== -1 ? (totalCount - originalIndex) : (filteredResumes.length - idx);
                const versionTag = `v${versionNum}.0`;

                tr.innerHTML = `
                    <td>
                        <span style="display: inline-flex; align-items: center; gap: 0.6rem;">
                            <i class="${fileIcon}" style="color: var(--primary); font-size: 1.1rem;"></i>
                            <strong>${escapeHtml(resume.fileName)}</strong>
                        </span>
                    </td>
                    <td><span class="version-badge"><i class="fa-solid fa-code-branch"></i> ${versionTag}</span></td>
                    <td>${formatDate(resume.uploadDate)}</td>
                    <td>${(resume.fileSize / 1024).toFixed(1)} KB</td>
                    <td><span class="status-badge ${statusClass}">${resume.parseStatus}</span></td>
                    <td class="actions">
                        <button class="btn btn-sm btn-outline" onclick="viewResumeDetails(${resume.id})">
                            <i class="fa-solid fa-magnifying-glass-chart"></i> View Report
                        </button>
                        <button class="btn btn-sm btn-primary" onclick="downloadReport(${resume.id}, 'strength')" title="Download Strength Report PDF">
                            <i class="fa-solid fa-file-pdf"></i> PDF
                        </button>
                        <button class="btn-danger-icon" onclick="deleteResume(${resume.id})" title="Delete File">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </td>
                `;
                tableBody.appendChild(tr);
            });
        }
    }
}

// ----------------------------------------------------
// RESUME UPLOAD FLOW
// ----------------------------------------------------
function initUpload() {
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('file-input');
    const btnBrowse = document.getElementById('btn-browse');

    btnBrowse.addEventListener('click', () => fileInput.click());
    
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleUpload(e.target.files[0]);
        }
    });

    // Drag-and-drop Events
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('dragover');
    });

    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('dragover');
    });

    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) {
            handleUpload(e.dataTransfer.files[0]);
        }
    });
}

function handleUpload(file) {
    // 1. Validation
    if (!file || file.size === 0) {
        showNotification('The selected file is empty (0 bytes). Please select a valid resume document.', 'warning');
        return;
    }

    const fileNameLower = (file.name || '').toLowerCase();
    const validExt = fileNameLower.endsWith('.pdf') || fileNameLower.endsWith('.docx');
    const allowedTypes = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];
    const validMime = file.type && allowedTypes.includes(file.type);

    if (!validExt && !validMime) {
        showNotification('Invalid file format! Please upload a PDF (.pdf) or Word document (.docx).', 'danger');
        return;
    }

    if (file.size > 10 * 1024 * 1024) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
        showNotification(`File size (${sizeMb} MB) exceeds the maximum allowed limit of 10MB. Please select a smaller file.`, 'danger');
        return;
    }

    // 2. Setup Progress UI
    const progressContainer = document.getElementById('upload-progress-container');
    const filenameEl = document.getElementById('upload-filename');
    const filesizeEl = document.getElementById('upload-filesize');
    const progressFill = document.getElementById('progress-bar-fill');
    const progressText = document.getElementById('progress-text');
    const progressPercent = document.getElementById('progress-percent');

    filenameEl.textContent = file.name;
    filesizeEl.textContent = `${(file.size / 1024).toFixed(1)} KB`;
    progressFill.style.width = '0%';
    progressText.textContent = 'Uploading file...';
    progressPercent.textContent = '0%';
    progressContainer.style.display = 'block';

    const fileIcon = document.getElementById('upload-file-icon');
    fileIcon.className = getFileIconClass(file.type || (fileNameLower.endsWith('.pdf') ? 'application/pdf' : 'application/msword'));

    // 3. Perform AJAX Upload
    const formData = new FormData();
    formData.append('file', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/resumes/upload', true);
    const csrfCookie = readCookie('XSRF-TOKEN');
    if (csrfCookie) xhr.setRequestHeader('X-XSRF-TOKEN', decodeURIComponent(csrfCookie));

    // Monitor upload progress
    xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
            const percentComplete = Math.round((e.loaded / e.total) * 100);
            // Limit fake upload progress to 90% until server parses it
            const displayPercent = Math.min(percentComplete, 90);
            progressFill.style.width = `${displayPercent}%`;
            progressPercent.textContent = `${displayPercent}%`;
            if (displayPercent === 90) {
                progressText.textContent = 'Extracting and parsing text...';
            }
        }
    };

    xhr.onload = () => {
        if (xhr.status === 200) {
            let uploadedResumeData = null;
            try {
                uploadedResumeData = JSON.parse(xhr.responseText);
            } catch (e) {}
            if (uploadedResumeData?.parseStatus === 'FAILED') {
                showNotification('The file was stored, but its contents could not be parsed.', 'danger');
                progressText.textContent = 'Parsing failed.';
                progressFill.style.backgroundColor = 'var(--danger)';
                loadResumes();
                return;
            }
            progressFill.style.width = '100%';
            progressPercent.textContent = '100%';
            progressText.textContent = 'Parsing complete!';
            
            showNotification('Resume uploaded and parsed successfully!', 'success');
            
            // Reload tables, profile dashboard, and render analysis summary
            setTimeout(() => {
                progressContainer.style.display = 'none';
                loadProfile();
                loadResumes();
                if (uploadedResumeData) {
                    renderAnalysisSummaryCard(uploadedResumeData);
                }
            }, 1000);
        } else {
            let errorMsg = 'Upload failed.';
            try {
                errorMsg = xhr.responseText || 'Upload failed.';
            } catch(e){}
            showNotification(errorMsg, 'danger');
            progressText.textContent = 'Parsing failed.';
            progressFill.style.backgroundColor = 'var(--danger)';
        }
    };

    xhr.onerror = () => {
        showNotification('Connection error during upload.', 'danger');
        progressText.textContent = 'Error connecting.';
    };

    xhr.send(formData);
}

function renderAnalysisSummaryCard(resume) {
    const summaryCard = document.getElementById('analysis-summary-card');
    if (!summaryCard) return;

    let parsed = {};
    if (resume && resume.parsedContent) {
        try {
            parsed = typeof resume.parsedContent === 'string' ? JSON.parse(resume.parsedContent) : resume.parsedContent;
        } catch(e) {}
    }

    const fileNameEl = document.getElementById('summary-filename-text');
    if (fileNameEl) fileNameEl.textContent = resume.fileName || 'Uploaded Resume';

    // Extract skills and calculate ATS score
    const skills = parsed.skills || parseJsonField(state.profile.skills) || [];
    const exp = parsed.experience || parseJsonField(state.profile.experience) || [];
    const edu = parsed.education || parseJsonField(state.profile.education) || [];
    const proj = parsed.projects || parseJsonField(state.profile.projects) || [];

    let base = 60;
    if (skills.length > 5) base += 15;
    else if (skills.length > 0) base += 8;
    if (exp.length > 0) base += 12;
    if (edu.length > 0) base += 8;
    if (proj.length > 0) base += 5;
    const score = Math.min(base, 95);

    const scoreCircle = document.getElementById('summary-score-circle');
    if (scoreCircle) scoreCircle.textContent = score;

    const ratingBadge = document.getElementById('summary-rating-badge');
    if (ratingBadge) {
        if (score >= 85) {
            ratingBadge.textContent = 'Excellent ATS Match';
            ratingBadge.className = 'badge badge-success';
        } else if (score >= 70) {
            ratingBadge.textContent = 'Strong ATS Match';
            ratingBadge.className = 'badge badge-primary';
        } else {
            ratingBadge.textContent = 'Needs Improvement';
            ratingBadge.className = 'badge badge-warning';
        }
    }

    const skillsContainer = document.getElementById('summary-matched-skills');
    if (skillsContainer) {
        skillsContainer.innerHTML = '';
        if (skills.length === 0) {
            skillsContainer.innerHTML = '<span class="text-muted" style="font-size: 0.82rem;">No specific skills extracted.</span>';
        } else {
            skills.slice(0, 8).forEach(sk => {
                const tag = document.createElement('span');
                tag.className = 'skill-tag-sm';
                tag.textContent = typeof sk === 'string' ? sk : (sk.name || sk.skillName || JSON.stringify(sk));
                skillsContainer.appendChild(tag);
            });
            if (skills.length > 8) {
                const tag = document.createElement('span');
                tag.className = 'skill-tag-sm tag-more';
                tag.textContent = `+${skills.length - 8} more`;
                skillsContainer.appendChild(tag);
            }
        }
    }

    const roleBadge = document.getElementById('summary-role-badge');
    if (roleBadge) {
        let detectedRole = 'Professional';
        if (parsed.detectedRole) {
            detectedRole = parsed.detectedRole;
        } else if (exp.length > 0 && exp[0].jobTitle) {
            detectedRole = exp[0].jobTitle;
        } else if (skills.some(s => (typeof s === 'string' ? s : '').toLowerCase().includes('java'))) {
            detectedRole = 'Java Developer';
        } else if (skills.some(s => (typeof s === 'string' ? s : '').toLowerCase().includes('python'))) {
            detectedRole = 'Python Data Engineer';
        }
        roleBadge.textContent = detectedRole;
    }

    // Bind action buttons
    const btnViewReport = document.getElementById('btn-summary-view-report');
    if (btnViewReport) {
        btnViewReport.onclick = () => {
            if (resume && resume.id) viewResumeDetails(resume.id);
        };
    }

    const btnCoverLetter = document.getElementById('btn-summary-cover-letter');
    if (btnCoverLetter) {
        btnCoverLetter.onclick = () => {
            const clNav = document.querySelector('.nav-item[data-view="cover-letter"]');
            if (clNav) clNav.click();
        };
    }

    const btnTemplates = document.getElementById('btn-summary-templates');
    if (btnTemplates) {
        btnTemplates.onclick = () => {
            const tmplNav = document.querySelector('.nav-item[data-view="templates"]');
            if (tmplNav) tmplNav.click();
        };
    }

    const btnClose = document.getElementById('btn-close-summary');
    if (btnClose) {
        btnClose.onclick = () => {
            summaryCard.style.display = 'none';
        };
    }

    summaryCard.style.display = 'block';
    summaryCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ----------------------------------------------------
// PROFILE ACTIONS: UPDATE & EDIT
// ----------------------------------------------------
function initProfileActions() {
    const btnSave = document.getElementById('btn-save-profile');
    btnSave.addEventListener('click', saveProfileData);

    // Skills Add Modal toggles
    const btnAddSkill = document.getElementById('btn-add-skill');
    const btnConfirmAddSkill = document.getElementById('btn-confirm-add-skill');
    const newSkillInput = document.getElementById('new-skill-input');
    const skillInputGroup = document.getElementById('skill-input-container');

    btnAddSkill.addEventListener('click', () => {
        skillInputGroup.style.display = skillInputGroup.style.display === 'none' ? 'flex' : 'none';
        newSkillInput.focus();
    });

    btnConfirmAddSkill.addEventListener('click', () => {
        const val = newSkillInput.value.trim();
        if (val) {
            const skills = parseJsonField(state.profile.skills);
            skills.push(val);
            state.profile.skills = JSON.stringify(skills);
            newSkillInput.value = '';
            skillInputGroup.style.display = 'none';
            renderSkillsTags();
            updateStats();
        }
    });

    newSkillInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') btnConfirmAddSkill.click();
    });

    // Add handlers for Education, Experience, Projects dialog templates
    document.getElementById('btn-add-edu').addEventListener('click', addEduPlaceholder);
    document.getElementById('btn-add-exp').addEventListener('click', addExpPlaceholder);
    document.getElementById('btn-add-project').addEventListener('click', addProjPlaceholder);
}

async function saveProfileData() {
    // Gather values from UI
    const prof = state.profile;
    prof.fullName = document.getElementById('prof-name').value;
    prof.email = document.getElementById('prof-email').value;
    prof.phone = document.getElementById('prof-phone').value;
    prof.linkedinUrl = document.getElementById('prof-linkedin').value;
    prof.githubUrl = document.getElementById('prof-github').value;
    prof.portfolioUrl = document.getElementById('prof-portfolio').value;

    try {
        const response = await fetch('/api/profile', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(prof)
        });

        if (!response.ok) throw new Error('Update failed');
        const data = await response.json();
        
        state.profile = data;
        updateProfileUI();
        showNotification('Profile updated successfully!', 'success');
    } catch(err) {
        console.error(err);
        showNotification('Failed to save profile changes.', 'danger');
    }
}

// Skill list removals (Global bindings)
window.removeSkill = function(index) {
    const skills = parseJsonField(state.profile.skills);
    skills.splice(index, 1);
    state.profile.skills = JSON.stringify(skills);
    renderSkillsTags();
    updateStats();
};

// Item Add Placeholders for clean simulation
function addEduPlaceholder() {
    const edus = parseJsonField(state.profile.education);
    edus.push({
        degree: 'Bachelor of Science in Computer Science',
        institution: 'State University',
        fieldOfStudy: 'Computer Science',
        endDate: '2025',
        gpa: '3.8'
    });
    state.profile.education = JSON.stringify(edus);
    renderEducationCards();
    updateStats();
    showNotification('Added template education item. Please click "Save Profile" to submit.', 'info');
}

window.removeEdu = function(index) {
    const edus = parseJsonField(state.profile.education);
    edus.splice(index, 1);
    state.profile.education = JSON.stringify(edus);
    renderEducationCards();
    updateStats();
};

function addExpPlaceholder() {
    const exps = parseJsonField(state.profile.experience);
    exps.push({
        jobTitle: 'Junior Software Engineer',
        company: 'InnovateTech Corp',
        startDate: '2023',
        endDate: 'Present',
        responsibilities: [
            'Collaborated with a team of developers to deliver clean, scalable features.',
            'Wrote comprehensive unit tests and automated build integration pipelines.'
        ]
    });
    state.profile.experience = JSON.stringify(exps);
    renderExperienceCards();
    updateStats();
    showNotification('Added template experience item. Please click "Save Profile" to submit.', 'info');
}

window.removeExp = function(index) {
    const exps = parseJsonField(state.profile.experience);
    exps.splice(index, 1);
    state.profile.experience = JSON.stringify(exps);
    renderExperienceCards();
    updateStats();
};

function addProjPlaceholder() {
    const projs = parseJsonField(state.profile.projects);
    projs.push({
        title: 'E-Commerce Microservice API',
        description: 'Designed a high-throughput API gateway resolving inventory management transactions.',
        technologies: ['Java', 'Spring Cloud', 'PostgreSQL', 'Docker']
    });
    state.profile.projects = JSON.stringify(projs);
    renderProjectsCards();
    updateStats();
    showNotification('Added template project item. Please click "Save Profile" to submit.', 'info');
}

window.removeProject = function(index) {
    const projs = parseJsonField(state.profile.projects);
    projs.splice(index, 1);
    state.profile.projects = JSON.stringify(projs);
    renderProjectsCards();
    updateStats();
};

// ----------------------------------------------------
// DELETE RESUME ACTION
// ----------------------------------------------------
window.deleteResume = async function(id) {
    if (!confirm('Are you sure you want to delete this resume? This cannot be undone.')) {
        return;
    }

    try {
        const response = await fetch(`/api/resumes/${id}`, { method: 'DELETE' });
        if (!response.ok) throw new Error('Delete failed');
        
        showNotification('Resume deleted successfully.', 'success');
        loadResumes();
    } catch(err) {
        console.error(err);
        showNotification('Failed to delete resume.', 'danger');
    }
};

// ----------------------------------------------------
// MODAL DETAILS DRAWER VIEW
// ----------------------------------------------------
window.viewResumeDetails = async function(id) {
    const modal = document.getElementById('parsed-details-modal');
    const titleEl = document.getElementById('modal-resume-title');
    const metaEl = document.getElementById('modal-resume-meta');
    const jsonEl = document.getElementById('raw-json-content');

    // 1. Show modal overlay
    modal.classList.add('open');

    // Reset tabs to default (Strength Report View)
    const tabs = modal.querySelectorAll('.modal-tab');
    const tabContents = modal.querySelectorAll('.tab-content');
    tabs.forEach(t => t.classList.remove('active'));
    tabContents.forEach(c => c.classList.remove('active'));
    
    const defaultTab = modal.querySelector('.modal-tab[data-tab="tab-strength"]');
    if (defaultTab) defaultTab.classList.add('active');
    const defaultContent = document.getElementById('tab-strength');
    if (defaultContent) defaultContent.classList.add('active');

    // Bind modal footer download buttons
    const btnDlStrength = document.getElementById('btn-download-strength');
    const btnDlGrammar = document.getElementById('btn-download-grammar');
    const btnDlAts = document.getElementById('btn-download-ats');
    const btnDlAi = document.getElementById('btn-download-ai');

    if (btnDlStrength) btnDlStrength.onclick = () => downloadReport(id, 'strength');
    if (btnDlGrammar) btnDlGrammar.onclick = () => downloadReport(id, 'grammar');
    if (btnDlAts) btnDlAts.onclick = () => downloadReport(id, 'ats');
    if (btnDlAi) btnDlAi.onclick = () => downloadReport(id, 'ai');

    const btnCopyShareReport = document.getElementById('btn-copy-share-report');
    if (btnCopyShareReport) btnCopyShareReport.onclick = () => copyShareableReport(id);

    // Reset Job Description match tab fields
    const jdTextarea = document.getElementById('jd-textarea');
    const matchResultsSection = document.getElementById('match-results-section');
    const jdFileInput = document.getElementById('jd-file-input');
    const jdFileStatus = document.getElementById('jd-file-status');
    if (jdTextarea) jdTextarea.value = '';
    if (matchResultsSection) matchResultsSection.style.display = 'none';
    if (jdFileStatus) jdFileStatus.textContent = 'No file chosen';
    if (jdFileInput) jdFileInput.value = '';

    // Handle JD file selection
    if (jdFileInput) {
        jdFileInput.onchange = (e) => {
            if (e.target.files.length > 0) {
                const file = e.target.files[0];
                jdFileStatus.textContent = file.name;
                const reader = new FileReader();
                reader.onload = (event) => {
                    jdTextarea.value = event.target.result;
                };
                reader.readAsText(file);
            }
        };
    }

    // Bind JD Match execution button
    const btnRunMatch = document.getElementById('btn-run-match');
    if (btnRunMatch) {
        btnRunMatch.onclick = async () => {
            const jdText = jdTextarea.value.trim();
            if (!jdText) {
                showNotification('Please paste or load a Job Description first.', 'danger');
                return;
            }
            btnRunMatch.disabled = true;
            btnRunMatch.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Calculating...';
            try {
                const res = await fetch(`/api/resumes/${id}/match`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ jobDescription: jdText })
                });
                if (!res.ok) throw new Error('Matching failed');
                const matchData = await res.json();
                renderMatchTab(matchData);
            } catch(err) {
                console.error(err);
                showNotification('Failed to compute job match.', 'danger');
            } finally {
                btnRunMatch.disabled = false;
                btnRunMatch.innerHTML = '<i class="fa-solid fa-calculator"></i> Calculate Match';
            }
        };
    }

    // 2. Fetch details from server
    try {
        const response = await fetch(`/api/resumes/${id}`);
        if (!response.ok) throw new Error('Failed to load resume details.');
        const resume = await response.json();

        // 3. Update title metadata
        titleEl.textContent = `Report: ${resume.fileName}`;
        metaEl.textContent = `Uploaded: ${formatDate(resume.uploadDate)} | Status: ${resume.parseStatus}`;

        // 4. Render Raw JSON Code View
        const parsed = JSON.parse(resume.parsedContent || '{}');
        jsonEl.textContent = JSON.stringify(parsed, null, 2);

        // 5. Render Structured View Fields
        document.getElementById('rep-name').textContent = parsed.name || 'Not extracted';
        document.getElementById('rep-email').textContent = parsed.email || 'Not extracted';
        document.getElementById('rep-phone').textContent = parsed.phone || 'Not extracted';
        document.getElementById('rep-linkedin').textContent = parsed.linkedin || 'Not extracted';
        document.getElementById('rep-github').textContent = parsed.github || 'Not extracted';
        document.getElementById('rep-portfolio').textContent = parsed.portfolio || 'Not extracted';

        // Render Skills tags
        const repSkillsContainer = document.getElementById('rep-skills');
        repSkillsContainer.innerHTML = '';
        if (parsed.skills && parsed.skills.length > 0) {
            parsed.skills.forEach(skill => {
                const span = document.createElement('span');
                span.className = 'report-skill';
                span.textContent = skill;
                repSkillsContainer.appendChild(span);
            });
        } else {
            repSkillsContainer.innerHTML = '<span class="text-muted">No skills parsed</span>';
        }

        // Render Education list
        const repEduContainer = document.getElementById('rep-education');
        repEduContainer.innerHTML = '';
        if (parsed.education && parsed.education.length > 0) {
            parsed.education.forEach(edu => {
                const div = document.createElement('div');
                div.className = 'report-item';
                div.innerHTML = `
                    <h5>${escapeHtml(edu.degree || 'Degree')}</h5>
                    <h6>${escapeHtml(edu.institution || 'Institution')}</h6>
                    <div class="dates">${escapeHtml(edu.fieldOfStudy || '')} ${edu.endDate ? '| ' + escapeHtml(edu.endDate) : ''}</div>
                    ${edu.gpa ? `<p>GPA: ${escapeHtml(edu.gpa)}</p>` : ''}
                `;
                repEduContainer.appendChild(div);
            });
        } else {
            repEduContainer.innerHTML = '<div class="text-muted">No education history parsed</div>';
        }

        // Render Experience list
        const repExpContainer = document.getElementById('rep-experience');
        repExpContainer.innerHTML = '';
        if (parsed.experience && parsed.experience.length > 0) {
            parsed.experience.forEach(exp => {
                const div = document.createElement('div');
                div.className = 'report-item';
                
                let bulletsHtml = '';
                if (exp.responsibilities && exp.responsibilities.length > 0) {
                    bulletsHtml = '<ul style="list-style: disc; padding-left: 1.2rem; margin-top: 0.4rem; font-size: 0.75rem; color: var(--text-muted);">';
                    exp.responsibilities.forEach(bullet => {
                        bulletsHtml += `<li>${escapeHtml(bullet)}</li>`;
                    });
                    bulletsHtml += '</ul>';
                }

                div.innerHTML = `
                    <h5>${escapeHtml(exp.jobTitle || 'Job Title')}</h5>
                    <h6>${escapeHtml(exp.company || 'Company')}</h6>
                    <div class="dates">${escapeHtml(exp.startDate || '')} - ${escapeHtml(exp.endDate || '')}</div>
                    ${bulletsHtml}
                `;
                repExpContainer.appendChild(div);
            });
        } else {
            repExpContainer.innerHTML = '<div class="text-muted">No experience history parsed</div>';
        }

        // Render Projects list
        const repProjContainer = document.getElementById('rep-projects');
        repProjContainer.innerHTML = '';
        if (parsed.projects && parsed.projects.length > 0) {
            parsed.projects.forEach(proj => {
                const div = document.createElement('div');
                div.className = 'report-item';

                let techTags = '';
                if (proj.technologies && proj.technologies.length > 0) {
                    techTags = '<div class="report-skills-tags mt-2">';
                    proj.technologies.forEach(tech => {
                        techTags += `<span class="report-skill">${escapeHtml(tech)}</span>`;
                    });
                    techTags += '</div>';
                }

                div.innerHTML = `
                    <h5>${escapeHtml(proj.title || 'Project Title')}</h5>
                    <p>${escapeHtml(proj.description || '')}</p>
                    ${techTags}
                `;
                repProjContainer.appendChild(div);
            });
        } else {
            repProjContainer.innerHTML = '<div class="text-muted">No projects parsed</div>';
        }

        // Fetch Strength Report
        fetch(`/api/resumes/${id}/strength-report`)
            .then(res => res.json())
            .then(strengthData => renderStrengthTab(strengthData))
            .catch(err => console.error("Error loading Strength report:", err));

        // Fetch Grammar Report
        fetch(`/api/resumes/${id}/grammar-report`)
            .then(res => res.json())
            .then(grammarData => renderGrammarTab(grammarData))
            .catch(err => console.error("Error loading Grammar report:", err));

        // Fetch ATS Report Metrics
        fetch(`/api/resumes/${id}/ats`)
            .then(res => res.json())
            .then(atsData => renderAtsTab(atsData))
            .catch(err => console.error("Error loading ATS data:", err));

        // Fetch AI Analysis Report Findings
        fetch(`/api/resumes/${id}/ai-analysis`)
            .then(res => res.json())
            .then(aiData => renderAiTab(aiData))
            .catch(err => console.error("Error loading AI analysis:", err));

        // Fetch AI Suggestions
        fetch(`/api/resumes/${id}/suggestions`)
            .then(res => res.json())
            .then(sugData => renderSuggestionsTab(sugData))
            .catch(err => console.error("Error loading suggestions:", err));

        // Fetch Skills Analysis
        fetch(`/api/resumes/${id}/skills-analysis`)
            .then(res => res.json())
            .then(skillsData => renderSkillsAnalysisTab(skillsData))
            .catch(err => console.error("Error loading skills analysis:", err));

    } catch (err) {
        console.error(err);
        jsonEl.textContent = 'Error loading file report details.';
    }

    // Bind tab switching
    tabs.forEach(tab => {
        tab.onclick = () => {
            tabs.forEach(t => t.classList.remove('active'));
            tabContents.forEach(c => c.classList.remove('active'));
            
            tab.classList.add('active');
            const targetContent = document.getElementById(tab.getAttribute('data-tab'));
            if (targetContent) targetContent.classList.add('active');
        };
    });

    // Close buttons
    const closeBtn = document.getElementById('btn-close-modal');
    const closeBtnFooter = document.getElementById('btn-close-modal-footer');
    
    const closeModal = () => modal.classList.remove('open');
    closeBtn.onclick = closeModal;
    closeBtnFooter.onclick = closeModal;
}

// ----------------------------------------------------
// TAB RENDERING ENGINE HELPERS
// ----------------------------------------------------
function renderAtsTab(data) {
    const scoreVal = data.atsScore || 0;
    const scoreValEl = document.getElementById('ats-score-value');
    if (scoreValEl) scoreValEl.textContent = `${scoreVal}%`;
    
    const ring = document.getElementById('ats-score-ring');
    if (ring) {
        ring.style.background = `conic-gradient(var(--primary) ${scoreVal * 3.6}deg, rgba(255, 255, 255, 0.05) 0deg)`;
    }

    const badge = document.getElementById('ats-compatibility-badge');
    if (badge) {
        badge.textContent = data.compatibility || 'UNKNOWN';
        badge.className = 'badge'; // Reset classes
        if (data.compatibility === 'EXCELLENT') {
            badge.classList.add('badge-success');
        } else if (data.compatibility === 'GOOD') {
            badge.classList.add('badge-info');
        } else if (data.compatibility === 'NEEDS_IMPROVEMENT') {
            badge.classList.add('badge-warning');
        } else {
            badge.classList.add('badge-danger');
        }
    }

    const scores = {
        'completeness': data.sectionCompletenessScore,
        'structure': data.structureScore,
        'keyword': data.keywordScore,
        'formatting': data.formattingScore,
        'readability': data.readabilityScore
    };

    for (const [key, val] of Object.entries(scores)) {
        const textEl = document.getElementById(`ats-${key}-score`);
        const fillEl = document.getElementById(`ats-${key}-fill`);
        if (textEl && fillEl) {
            textEl.textContent = `${val}%`;
            fillEl.style.width = `${val}%`;
            if (val >= 80) {
                fillEl.style.backgroundColor = 'var(--success)';
            } else if (val >= 60) {
                fillEl.style.backgroundColor = 'var(--secondary)';
            } else if (val >= 45) {
                fillEl.style.backgroundColor = 'var(--warning)';
            } else {
                fillEl.style.backgroundColor = 'var(--danger)';
            }
        }
    }
}

function renderMatchTab(data) {
    const resultsSection = document.getElementById('match-results-section');
    if (resultsSection) resultsSection.style.display = 'block';

    const pct = data.resumeMatchPercentage || 0;
    const pctValEl = document.getElementById('match-pct-value');
    if (pctValEl) pctValEl.textContent = `${pct}%`;
    
    const pctCard = document.querySelector('.match-percentage-card');
    if (pctCard) {
        pctCard.style.borderColor = pct >= 80 ? 'var(--success)' : pct >= 55 ? 'var(--secondary)' : 'var(--danger)';
    }

    const skillVal = document.getElementById('match-skill-val');
    if (skillVal) skillVal.textContent = `${data.skillMatch}%`;
    const expVal = document.getElementById('match-experience-val');
    if (expVal) expVal.textContent = `${data.experienceMatch}%`;
    const eduVal = document.getElementById('match-education-val');
    if (eduVal) eduVal.textContent = `${data.educationMatch}%`;
    const compVal = document.getElementById('match-compatibility-val');
    if (compVal) compVal.textContent = `${data.overallCompatibilityScore}%`;

    const skillsContainer = document.getElementById('missing-skills-tags');
    if (skillsContainer) {
        skillsContainer.innerHTML = '';
        if (data.missingSkills && data.missingSkills.length > 0) {
            data.missingSkills.forEach(skill => {
                const span = document.createElement('span');
                span.className = 'missing-tag skill-missing';
                span.textContent = skill;
                skillsContainer.appendChild(span);
            });
        } else {
            skillsContainer.innerHTML = '<span class="text-muted small">No missing skills detected! Perfect match.</span>';
        }
    }

    const kwContainer = document.getElementById('missing-keywords-tags');
    if (kwContainer) {
        kwContainer.innerHTML = '';
        if (data.missingKeywords && data.missingKeywords.length > 0) {
            data.missingKeywords.forEach(kw => {
                const span = document.createElement('span');
                span.className = 'missing-tag kw-missing';
                span.textContent = kw;
                kwContainer.appendChild(span);
            });
        } else {
            kwContainer.innerHTML = '<span class="text-muted small">No missing keywords detected.</span>';
        }
    }

    const semantic = data.semanticMatch || {};
    const semanticScore = document.getElementById('semantic-match-score');
    const semanticStatus = document.getElementById('semantic-match-status');
    const requirements = document.getElementById('semantic-requirements');
    if (semanticScore) {
        const score = Number(semantic.semantic_similarity_score);
        semanticScore.textContent = semantic.status === 'completed' && Number.isFinite(score) ? `${score.toFixed(1)}%` : '--';
    }
    if (semanticStatus) {
        const message = semantic.status === 'completed'
            ? `Completed in ${semantic.processing_time_ms ?? '—'} ms. Similarity ranks textual alignment; it does not estimate qualification.`
            : (semantic.error?.message || 'Semantic matching is unavailable. The rule-based result above is still available.');
        semanticStatus.textContent = message;
    }
    if (requirements) {
        requirements.replaceChildren();
        (semantic.requirement_matches || []).forEach(item => {
            const card = document.createElement('div');
            card.className = 'semantic-requirement';
            const title = document.createElement('div');
            title.className = 'semantic-requirement-title';
            title.textContent = item.requirement || '';
            const status = document.createElement('div');
            status.className = 'semantic-requirement-status';
            status.textContent = `${String(item.evidence_signal || 'unclassified').replaceAll('_', ' ')} · similarity ${Number(item.cosine_similarity || 0).toFixed(2)}`;
            card.append(title, status);
            if (item.matched_excerpt) {
                const evidence = document.createElement('p');
                evidence.className = 'semantic-requirement-evidence';
                evidence.textContent = `Closest resume text: “${item.matched_excerpt}”`;
                card.appendChild(evidence);
            }
            if (item.exact_terms_found?.length) {
                const exactTerms = document.createElement('p');
                exactTerms.className = 'semantic-requirement-evidence';
                exactTerms.textContent = `Exact terms found: ${item.exact_terms_found.join(', ')}`;
                card.appendChild(exactTerms);
            }
            if (item.terms_not_found_verbatim?.length) {
                const absentTerms = document.createElement('p');
                absentTerms.className = 'semantic-requirement-evidence';
                absentTerms.textContent = `Terms not found verbatim (not proof of a missing qualification): ${item.terms_not_found_verbatim.join(', ')}`;
                card.appendChild(absentTerms);
            }
            requirements.appendChild(card);
        });
    }
}

function renderAiTab(data) {
    const structEl = document.getElementById('ai-structure-text');
    if (structEl) structEl.textContent = data.structure || '--';
    const formEl = document.getElementById('ai-formatting-text');
    if (formEl) formEl.textContent = data.formatting || '--';
    const toneEl = document.getElementById('ai-tone-text');
    if (toneEl) toneEl.textContent = data.professionalTone || '--';
    const readEl = document.getElementById('ai-readability-text');
    if (readEl) readEl.textContent = data.readability || '--';
    const lenEl = document.getElementById('ai-length-text');
    if (lenEl) lenEl.textContent = data.length || '--';

    const renderList = (elId, list, fallbackText = "None detected.") => {
        const el = document.getElementById(elId);
        if (!el) return;
        el.innerHTML = '';
        const isNotOk = list && list.length > 0 && 
                        list[0] !== "No duplicate sections found." && 
                        list[0] !== "No major spelling errors detected." && 
                        list[0] !== "Grammar looks solid.";
        if (isNotOk) {
            list.forEach(item => {
                const li = document.createElement('li');
                li.textContent = item;
                el.appendChild(li);
            });
        } else {
            const li = document.createElement('li');
            li.className = 'text-muted italic';
            li.style.listStyleType = 'none';
            li.textContent = list && list.length > 0 ? list[0] : fallbackText;
            el.appendChild(li);
        }
    };

    renderList('ai-duplicates-list', data.duplicateContent, "No duplicate content detected.");
    renderList('ai-spelling-list', data.spelling, "No spelling issues found.");
    renderList('ai-grammar-list', data.grammar, "No grammar issues found.");
    renderList('ai-weak-sentences-list', data.weakSentences, "No weak sentences detected.");
    renderList('ai-passive-voice-list', data.passiveVoice, "No passive voice usage detected.");
}

// ----------------------------------------------------
// HELPERS & DYNAMIC UTILITIES
// ----------------------------------------------------
function getFileIconClass(mimeType) {
    if (!mimeType) return 'fa-solid fa-file';
    if (mimeType.includes('pdf')) {
        return 'fa-solid fa-file-pdf';
    } else if (mimeType.includes('word') || mimeType.includes('msword')) {
        return 'fa-solid fa-file-word';
    }
    return 'fa-solid fa-file';
}

function formatDate(dateString) {
    if (!dateString) return 'Just now';
    try {
        const date = new Date(dateString);
        return date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch(e) {
        return dateString;
    }
}

function escapeHtml(str) {
    if (!str) return '';
    return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function showNotification(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast-notification ${type}`;
    
    const icon = type === 'success' ? 'fa-circle-check' : 
                 type === 'danger' ? 'fa-circle-exclamation' : 'fa-circle-info';
                 
    toast.innerHTML = `
        <i class="fa-solid ${icon}"></i>
        <span>${escapeHtml(message)}</span>
    `;
    
    document.body.appendChild(toast);
    
    // Animate enter
    setTimeout(() => toast.classList.add('show'), 50);
    
    // Animate exit
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// Append styling for toast notifications dynamically to keep code clean
const style = document.createElement('style');
style.textContent = `
.toast-notification {
    position: fixed;
    bottom: 2rem;
    right: 2rem;
    background: var(--bg-card);
    backdrop-filter: blur(10px);
    border: 1px solid var(--border-color);
    padding: 1rem 1.5rem;
    border-radius: 12px;
    display: flex;
    align-items: center;
    gap: 0.8rem;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    z-index: 2000;
    transform: translateY(20px);
    opacity: 0;
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}
.toast-notification.show {
    transform: translateY(0);
    opacity: 1;
}
.toast-notification.success {
    border-color: rgba(0, 230, 118, 0.3);
}
.toast-notification.success i {
    color: var(--success);
}
.toast-notification.danger {
    border-color: rgba(255, 23, 68, 0.3);
}
.toast-notification.danger i {
    color: var(--danger);
}
.toast-notification.info {
    border-color: rgba(0, 240, 255, 0.3);
}
.toast-notification.info i {
    color: var(--secondary);
}
`;
document.head.appendChild(style);

// ----------------------------------------------------
// THEME TOGGLE ENGINE
// ----------------------------------------------------
function initThemeToggle() {
    const btnToggle = document.getElementById('btn-theme-toggle');
    if (!btnToggle) return;

    const currentTheme = localStorage.getItem('theme') || 'light';
    if (currentTheme === 'dark') {
        document.body.classList.add('dark-mode');
        btnToggle.innerHTML = '<i class="fa-solid fa-sun"></i>';
    } else {
        document.body.classList.remove('dark-mode');
        btnToggle.innerHTML = '<i class="fa-solid fa-moon"></i>';
    }

    btnToggle.addEventListener('click', () => {
        document.body.classList.toggle('dark-mode');
        const isDark = document.body.classList.contains('dark-mode');
        localStorage.setItem('theme', isDark ? 'dark' : 'light');
        btnToggle.innerHTML = isDark ? '<i class="fa-solid fa-sun"></i>' : '<i class="fa-solid fa-moon"></i>';
    });
}

// ----------------------------------------------------
// ADVANCED FEATURES RENDERERS
// ----------------------------------------------------
function renderSuggestionsTab(data) {
    const fields = [
        'summary', 'experience', 'projects', 'skills', 'education', 
        'certifications', 'achievements', 'action-verbs', 
        'keyword-optimization', 'industry-improvements'
    ];
    fields.forEach(f => {
        const propName = f.replace(/-([a-z])/g, (g) => g[1].toUpperCase());
        const el = document.getElementById(`sug-${f}`);
        if (el) {
            el.textContent = data[propName] || 'No suggestions available.';
        }
    });
}

function renderSkillsAnalysisTab(data) {
    // 1. Skill Distribution (e.g. bar chart)
    const distContainer = document.getElementById('skills-dist-container');
    if (distContainer) {
        distContainer.innerHTML = '';
        const dist = data.distribution || {};
        for (const [key, val] of Object.entries(dist)) {
            const row = document.createElement('div');
            row.className = 'breakdown-card';
            row.style.padding = '0.75rem';
            row.innerHTML = `
                <div class="breakdown-info">
                    <span>${escapeHtml(key)}</span>
                    <strong>${val} skill(s)</strong>
                </div>
                <div class="ats-progress-bar">
                    <div class="fill" style="width: ${Math.min(val * 20, 100)}%; background-color: var(--secondary);"></div>
                </div>
            `;
            distContainer.appendChild(row);
        }
    }

    // 2. Skill Strength Graph
    const strengthContainer = document.getElementById('skills-strength-container');
    if (strengthContainer) {
        strengthContainer.innerHTML = '';
        const strength = data.strength || {};
        for (const [key, val] of Object.entries(strength)) {
            const row = document.createElement('div');
            row.className = 'breakdown-card';
            row.style.padding = '0.75rem';
            
            const color = val >= 80 ? 'var(--success)' : val >= 60 ? 'var(--secondary)' : val >= 45 ? 'var(--warning)' : 'var(--danger)';
            row.innerHTML = `
                <div class="breakdown-info">
                    <span>${escapeHtml(key)} Strength</span>
                    <strong>${val}%</strong>
                </div>
                <div class="ats-progress-bar">
                    <div class="fill" style="width: ${val}%; background-color: ${color};"></div>
                </div>
            `;
            strengthContainer.appendChild(row);
        }
    }

    // 3. Categorized skills tags list
    const categorizedContainer = document.getElementById('categorized-skills-container');
    if (categorizedContainer) {
        categorizedContainer.innerHTML = '';
        const cats = data.categories || {};
        const catLabels = {
            'languages': 'Programming Languages',
            'frameworks': 'Frameworks & Libraries',
            'databases': 'Databases',
            'cloud': 'Cloud Technologies',
            'devops': 'DevOps & CI/CD',
            'aiml': 'AI/ML Skills',
            'tools': 'Developer Tools',
            'softSkills': 'Soft Skills & Methods'
        };

        for (const [key, label] of Object.entries(catLabels)) {
            const list = cats[key] || [];
            if (list.length === 0) continue;

            const section = document.createElement('div');
            section.className = 'skill-category-item';
            
            let tagsHtml = '';
            list.forEach(skill => {
                tagsHtml += `<span class="report-skill">${escapeHtml(skill)}</span>`;
            });

            section.innerHTML = `
                <h6>${escapeHtml(label)}</h6>
                <div class="skill-category-tags">
                    ${tagsHtml}
                </div>
            `;
            categorizedContainer.appendChild(section);
        }
        if (categorizedContainer.children.length === 0) {
            categorizedContainer.innerHTML = '<p class="text-muted small">No categorized skills found.</p>';
        }
    }

    // 4. Missing Skills Gaps tags
    const missingContainer = document.getElementById('skills-missing-container');
    if (missingContainer) {
        missingContainer.innerHTML = '';
        if (data.missingSkills && data.missingSkills.length > 0) {
            data.missingSkills.forEach(skill => {
                const span = document.createElement('span');
                span.className = 'missing-tag skill-missing';
                span.textContent = skill;
                missingContainer.appendChild(span);
            });
        } else {
            missingContainer.innerHTML = '<span class="text-muted small">No major skill gaps identified!</span>';
        }
    }

    // 5. Recommended Skills tags
    const recContainer = document.getElementById('skills-recommended-container');
    if (recContainer) {
        recContainer.innerHTML = '';
        if (data.recommendedSkills && data.recommendedSkills.length > 0) {
            data.recommendedSkills.forEach(skill => {
                const span = document.createElement('span');
                span.className = 'missing-tag kw-missing';
                span.textContent = skill;
                recContainer.appendChild(span);
            });
        } else {
            recContainer.innerHTML = '<span class="text-muted small">Profile is well optimized.</span>';
        }
    }
}

// ----------------------------------------------------
// DOWNLOAD REPORT HANDLER
// ----------------------------------------------------
window.downloadReport = function(id, type = 'strength') {
    if (!id) return;
    downloadReportPdf(id, type);
};

function getActiveShareReportType() {
    const activeTab = document.querySelector('#parsed-details-modal .modal-tab.active');
    const reportTypes = {
        'tab-strength': 'strength',
        'tab-grammar': 'grammar',
        'tab-ats': 'ats',
        'tab-ai': 'ai'
    };
    return activeTab ? reportTypes[activeTab.getAttribute('data-tab')] : null;
}

window.copyShareableReport = async function(id) {
    const type = getActiveShareReportType();
    if (!type) {
        showNotification('Choose a Strength, Grammar, ATS, or AI Analysis report to share.', 'info');
        return;
    }

    const tab = document.getElementById(`tab-${type}`);
    const reportContent = tab ? tab.innerText.trim() : '';
    if (!reportContent || reportContent === 'Loading...') {
        showNotification('The selected report is not ready to copy yet.', 'info');
        return;
    }

    const reportTitles = {
        strength: 'Resume Strength Report',
        grammar: 'Grammar and Writing Report',
        ats: 'ATS Readiness Report',
        ai: 'AI Analysis Report'
    };
    const resumeTitle = document.getElementById('modal-resume-title')?.innerText || 'Resume';
    const disclaimer = 'Generated by AI Resume Analyzer, an application under development. Automated results may contain errors; please verify important findings using another application or a qualified reviewer.';
    const shareText = `AI Resume Analyzer - ${reportTitles[type]}\n${resumeTitle}\n\n${reportContent}\n\n${disclaimer}`;

    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(shareText);
        } else {
            const textarea = document.createElement('textarea');
            textarea.value = shareText;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            document.body.appendChild(textarea);
            textarea.select();
            const copied = document.execCommand('copy');
            textarea.remove();
            if (!copied) throw new Error('Clipboard access was denied.');
        }

        showNotification('Shareable report copied, including its verification note.', 'success');
    } catch (err) {
        console.error(err);
        showNotification(err.message || 'Could not copy the report.', 'danger');
    }
};

window.downloadShareableReport = function(id) {
    const type = getActiveShareReportType();
    if (!type) {
        showNotification('Choose a Strength, Grammar, ATS, or AI Analysis report to download.', 'info');
        return;
    }

    downloadReportPdf(id, type);
};

function downloadReportPdf(id, type) {
    fetch(`/api/resumes/${id}/share-report/${type}`)
        .then(async response => {
            const contentType = response.headers.get('Content-Type') || '';
            if (!response.ok || !contentType.toLowerCase().includes('application/pdf')) {
                throw new Error('The server is still serving the older text export. Restart the updated Spring Boot app, then try again. No text file was downloaded.');
            }

            const pdfBlob = await response.blob();
            const contentDisposition = response.headers.get('Content-Disposition') || '';
            const filenameMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
            const filename = filenameMatch && filenameMatch[1].toLowerCase().endsWith('.pdf')
                ? filenameMatch[1]
                : `Resume_${type}_Report.pdf`;
            const pdfUrl = URL.createObjectURL(pdfBlob);
            const link = document.createElement('a');
            link.href = pdfUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 1000);
            showNotification('PDF report downloaded with its verification note.', 'success');
        })
        .catch(err => {
            console.error(err);
            showNotification(err.message || 'Could not download the PDF report.', 'danger');
        });
}

// ----------------------------------------------------
// RENDER STRENGTH TAB
// ----------------------------------------------------
function renderStrengthTab(data) {
    if (!data) return;

    // Rating Overview
    const ratingNode = data.resumeRating || {};
    const ratingScore = ratingNode.score || 0;
    const ratingGrade = ratingNode.grade || '--';

    const scoreEl = document.getElementById('strength-rating-score');
    if (scoreEl) scoreEl.textContent = ratingScore;
    const gradeEl = document.getElementById('strength-rating-grade');
    if (gradeEl) gradeEl.textContent = ratingGrade;
    const bigEl = document.getElementById('str-rating-big');
    if (bigEl) bigEl.textContent = `${ratingScore} / 100`;
    const labelEl = document.getElementById('str-rating-label');
    if (labelEl) labelEl.textContent = `Grade: ${ratingGrade}`;

    // 1. Resume Strengths
    const strList = document.getElementById('str-strengths-list');
    if (strList) {
        strList.innerHTML = '';
        if (data.strengths && data.strengths.length > 0) {
            data.strengths.forEach(str => {
                const li = document.createElement('li');
                li.innerHTML = `<i class="fa-solid fa-check text-success mr-2"></i> ${escapeHtml(str)}`;
                strList.appendChild(li);
            });
        } else {
            strList.innerHTML = '<li class="text-muted">No strengths evaluated.</li>';
        }
    }

    // 2. Weaknesses
    const weakList = document.getElementById('str-weaknesses-list');
    if (weakList) {
        weakList.innerHTML = '';
        if (data.weaknesses && data.weaknesses.length > 0) {
            data.weaknesses.forEach(w => {
                const li = document.createElement('li');
                li.innerHTML = `<i class="fa-solid fa-triangle-exclamation text-danger mr-2"></i> ${escapeHtml(w)}`;
                weakList.appendChild(li);
            });
        } else {
            weakList.innerHTML = '<li class="text-muted">No major weaknesses identified.</li>';
        }
    }

    // 3. Missing Sections
    const missingContainer = document.getElementById('str-missing-sections-tags');
    if (missingContainer) {
        missingContainer.innerHTML = '';
        if (data.missingSections && data.missingSections.length > 0) {
            data.missingSections.forEach(sec => {
                const span = document.createElement('span');
                span.className = 'missing-tag skill-missing';
                span.textContent = sec;
                missingContainer.appendChild(span);
            });
        } else {
            missingContainer.innerHTML = '<span class="text-muted small"><i class="fa-solid fa-circle-check text-success"></i> All standard resume sections present!</span>';
        }
    }

    // 4. ATS Readiness
    const atsNode = data.atsReadiness || {};
    const atsBadge = document.getElementById('str-ats-badge');
    if (atsBadge) {
        const rating = atsNode.rating || 'POOR';
        atsBadge.textContent = rating;
        atsBadge.className = 'badge ' + (rating === 'EXCELLENT' ? 'badge-success' : rating === 'GOOD' ? 'badge-info' : 'badge-warning');
    }
    const atsScoreText = document.getElementById('str-ats-score-text');
    if (atsScoreText) atsScoreText.textContent = `${atsNode.score || 0}% ATS Compatibility`;
    const atsSummary = document.getElementById('str-ats-summary-text');
    if (atsSummary) atsSummary.textContent = atsNode.summary || '';

    // 6. Improvement Suggestions
    const sugList = document.getElementById('str-suggestions-list');
    if (sugList) {
        sugList.innerHTML = '';
        if (data.improvementSuggestions && data.improvementSuggestions.length > 0) {
            data.improvementSuggestions.forEach(sug => {
                const li = document.createElement('li');
                li.innerHTML = `<i class="fa-solid fa-lightbulb text-warning mr-2"></i> ${escapeHtml(sug)}`;
                sugList.appendChild(li);
            });
        } else {
            sugList.innerHTML = '<li class="text-muted">No pending improvement suggestions.</li>';
        }
    }
}

// ----------------------------------------------------
// RENDER GRAMMAR & WRITING TAB
// ----------------------------------------------------
function renderGrammarTab(data) {
    if (!data) return;

    // 1. Grammar Errors
    const grmList = document.getElementById('grm-errors-list');
    if (grmList) {
        grmList.innerHTML = '';
        if (data.grammarErrors && data.grammarErrors.length > 0) {
            data.grammarErrors.forEach(err => {
                const li = document.createElement('li');
                li.textContent = err;
                grmList.appendChild(li);
            });
        } else {
            grmList.innerHTML = '<li class="text-muted italic">No grammar errors found.</li>';
        }
    }

    // 2. Spelling Mistakes
    const spellingContainer = document.getElementById('grm-spelling-container');
    if (spellingContainer) {
        spellingContainer.innerHTML = '';
        if (data.spellingMistakes && data.spellingMistakes.length > 0) {
            data.spellingMistakes.forEach(item => {
                const div = document.createElement('div');
                div.className = 'spelling-item-card mb-2';
                div.innerHTML = `
                    <p class="mb-1"><span class="text-danger">Found typo:</span> <strong>"${escapeHtml(item.found || '')}"</strong></p>
                    <p class="mb-0 text-success small"><i class="fa-solid fa-arrow-right"></i> Suggested correction: <strong>"${escapeHtml(item.suggestion || '')}"</strong></p>
                `;
                spellingContainer.appendChild(div);
            });
        } else {
            spellingContainer.innerHTML = '<p class="text-muted small mb-0"><i class="fa-solid fa-check text-success"></i> No spelling errors found.</p>';
        }
    }

    // 3. Readability
    const readNode = data.readability || {};
    const readScore = document.getElementById('grm-readability-score');
    if (readScore) readScore.textContent = `${readNode.score || 0} / 100`;
    const readLevel = document.getElementById('grm-readability-level');
    if (readLevel) readLevel.textContent = readNode.level || 'Moderate';
    const readGrade = document.getElementById('grm-readability-grade');
    if (readGrade) readGrade.textContent = readNode.grade || '';

    // 4. Writing Style
    const styleNode = data.writingStyle || {};
    const actionCount = document.getElementById('grm-action-count');
    if (actionCount) actionCount.textContent = styleNode.actionVerbsCount || 0;
    const passiveCount = document.getElementById('grm-passive-count');
    if (passiveCount) passiveCount.textContent = styleNode.passiveVoiceCount || 0;
    const styleRating = document.getElementById('grm-style-rating');
    if (styleRating) styleRating.textContent = styleNode.styleRating || '--';

    // 5. Professional Language & Tone
    const toneNode = data.professionalLanguage || {};
    const toneStatus = document.getElementById('grm-tone-status');
    if (toneStatus) toneStatus.textContent = toneNode.status || 'Professional';
    const formalScore = document.getElementById('grm-formal-score');
    if (formalScore) formalScore.textContent = `${toneNode.formalScore || 95}%`;
    const toneSummary = document.getElementById('grm-tone-summary');
    if (toneSummary) toneSummary.textContent = toneNode.summary || '';

    // 6. Sentence Structure
    const sentenceNode = data.sentenceStructure || {};
    const avgSentence = document.getElementById('grm-avg-sentence');
    if (avgSentence) avgSentence.textContent = `${sentenceNode.avgSentenceLength || 0} words`;
    const totalSentences = document.getElementById('grm-total-sentences');
    if (totalSentences) totalSentences.textContent = sentenceNode.totalSentences || 0;
    const flowRating = document.getElementById('grm-sentence-flow');
    if (flowRating) flowRating.textContent = sentenceNode.flowRating || '--';
}

// ----------------------------------------------------
// FEATURE 13 & 14: DROPDOWNS, COMPARISON & COVER LETTER
// ----------------------------------------------------
function populateDropdowns() {
    const v1Select = document.getElementById('compare-v1-select');
    const v2Select = document.getElementById('compare-v2-select');
    const clSelect = document.getElementById('cl-resume-select');
    const tmplSelect = document.getElementById('tmpl-source-select');

    if (!state.resumes || state.resumes.length === 0) {
        if (v1Select) v1Select.innerHTML = '<option value="">No uploaded resumes found</option>';
        if (v2Select) v2Select.innerHTML = '<option value="">No uploaded resumes found</option>';
        if (clSelect) clSelect.innerHTML = '<option value="">No uploaded resumes found</option>';
        if (tmplSelect) tmplSelect.innerHTML = '<option value="profile">Use Active Career Profile Data</option>';
        return;
    }

    const totalCount = state.resumes.length;

    let optionsHtml = '<option value="">Select a resume version...</option>';
    let tmplOptionsHtml = '<option value="profile">Use Active Career Profile Data</option>';

    state.resumes.forEach((r, idx) => {
        const versionNum = totalCount - idx;
        const label = `${r.fileName} (v${versionNum}.0 - ${formatDate(r.uploadDate)})`;
        optionsHtml += `<option value="${r.id}">${escapeHtml(label)}</option>`;
        tmplOptionsHtml += `<option value="${r.id}">Uploaded Resume: ${escapeHtml(label)}</option>`;
    });

    if (v1Select) {
        const val1 = v1Select.value;
        v1Select.innerHTML = optionsHtml;
        if (val1 && state.resumes.some(r => r.id == val1)) v1Select.value = val1;
        else if (state.resumes.length >= 2) v1Select.value = state.resumes[state.resumes.length - 1].id;
        else if (state.resumes.length >= 1) v1Select.value = state.resumes[0].id;
    }

    if (v2Select) {
        const val2 = v2Select.value;
        v2Select.innerHTML = optionsHtml;
        if (val2 && state.resumes.some(r => r.id == val2)) v2Select.value = val2;
        else if (state.resumes.length >= 1) v2Select.value = state.resumes[0].id;
    }

    if (clSelect) {
        const valCl = clSelect.value;
        clSelect.innerHTML = optionsHtml;
        if (valCl && state.resumes.some(r => r.id == valCl)) clSelect.value = valCl;
        else if (state.resumes.length >= 1) clSelect.value = state.resumes[0].id;
    }

    if (tmplSelect) {
        const valTmpl = tmplSelect.value;
        tmplSelect.innerHTML = tmplOptionsHtml;
        if (valTmpl && (valTmpl === 'profile' || state.resumes.some(r => r.id == valTmpl))) tmplSelect.value = valTmpl;
    }
}

function initComparisonAndCoverLetter() {
    // 1. Run Comparison Event Listener
    const btnCompare = document.getElementById('btn-run-comparison');
    if (btnCompare) {
        btnCompare.addEventListener('click', async () => {
            const v1El = document.getElementById('compare-v1-select');
            const v2El = document.getElementById('compare-v2-select');
            const id1 = v1El ? v1El.value : '';
            const id2 = v2El ? v2El.value : '';

            if (!id1 || !id2) {
                showNotification('Please select two resume versions to compare.', 'warning');
                return;
            }
            if (id1 === id2) {
                showNotification('Please select two DIFFERENT resume versions for comparison.', 'warning');
                return;
            }

            btnCompare.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Comparing...';
            btnCompare.disabled = true;

            try {
                const response = await fetch('/api/resumes/compare', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id1: parseInt(id1), id2: parseInt(id2) })
                });

                if (!response.ok) throw new Error('Comparison request failed');
                const data = await response.json();
                renderComparisonResults(data);
                showNotification('Resume comparison complete!', 'success');
            } catch (err) {
                showNotification('Error comparing resumes: ' + err.message, 'danger');
            } finally {
                btnCompare.innerHTML = '<i class="fa-solid fa-scale-balanced"></i> Compare Versions';
                btnCompare.disabled = false;
            }
        });
    }

    // 2. Generate Cover Letter Event Listener
    const btnGenerateCL = document.getElementById('btn-generate-cover-letter');
    if (btnGenerateCL) {
        btnGenerateCL.addEventListener('click', async () => {
            const clSelectEl = document.getElementById('cl-resume-select');
            const resumeId = clSelectEl ? clSelectEl.value : '';
            const companyName = (document.getElementById('cl-company-name')?.value || '').trim();
            const jobRole = (document.getElementById('cl-job-role')?.value || '').trim();
            const jobDescription = (document.getElementById('cl-job-desc')?.value || '').trim();

            if (!resumeId) {
                showNotification('Please select a source resume.', 'warning');
                return;
            }
            if (!companyName || !jobRole) {
                showNotification('Please enter both Target Company Name and Job Role.', 'warning');
                return;
            }

            btnGenerateCL.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating Cover Letter...';
            btnGenerateCL.disabled = true;

            try {
                const response = await fetch('/api/resumes/cover-letter', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        resumeId: parseInt(resumeId),
                        companyName: companyName,
                        jobRole: jobRole,
                        jobDescription: jobDescription
                    })
                });

                if (!response.ok) throw new Error('Cover letter generation failed');
                const data = await response.json();
                const outputEl = document.getElementById('cover-letter-output');
                if (outputEl) {
                    outputEl.textContent = data.coverLetter || 'No cover letter content generated.';
                }
                showNotification('AI Cover Letter generated successfully!', 'success');
            } catch (err) {
                showNotification('Error generating cover letter: ' + err.message, 'danger');
            } finally {
                btnGenerateCL.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Generate AI Cover Letter';
                btnGenerateCL.disabled = false;
            }
        });
    }

    // 3. Copy Cover Letter
    const btnCopyCL = document.getElementById('btn-copy-cover-letter');
    if (btnCopyCL) {
        btnCopyCL.addEventListener('click', () => {
            const text = document.getElementById('cover-letter-output').textContent;
            if (!text || text.includes('Click "Generate AI Cover Letter"')) {
                showNotification('Generate a cover letter first to copy.', 'warning');
                return;
            }
            navigator.clipboard.writeText(text).then(() => {
                showNotification('Cover letter copied to clipboard!', 'info');
            }).catch(err => {
                showNotification('Failed to copy: ' + err.message, 'danger');
            });
        });
    }

    // 4. Download Cover Letter
    const btnDownloadCL = document.getElementById('btn-download-cover-letter');
    if (btnDownloadCL) {
        btnDownloadCL.addEventListener('click', () => {
            const text = document.getElementById('cover-letter-output').textContent;
            if (!text || text.includes('Click "Generate AI Cover Letter"')) {
                showNotification('Generate a cover letter first to download.', 'warning');
                return;
            }
            const blob = new Blob([text], { type: 'text/plain' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'Cover_Letter.txt';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            showNotification('Cover Letter downloaded as text file!', 'info');
        });
    }
}

function renderComparisonResults(data) {
    const container = document.getElementById('compare-results-container');
    if (!container) return;

    container.style.display = 'block';

    const r1 = data.resume1 || {};
    const r2 = data.resume2 || {};
    const delta = data.atsScoreImprovement || 0;
    const rate = data.improvementPercentage || 0;

    // Delta Big Stat
    const deltaEl = document.getElementById('cmp-ats-delta');
    if (deltaEl) {
        deltaEl.textContent = (delta >= 0 ? '+' : '') + delta + '%';
        deltaEl.className = 'big-stat ' + (delta >= 0 ? 'text-green' : 'text-danger');
    }

    const detailEl = document.getElementById('cmp-ats-detail');
    if (detailEl) {
        detailEl.textContent = `${r1.fileName || 'Version 1'}: ${r1.atsScore || 0}% → ${r2.fileName || 'Version 2'}: ${r2.atsScore || 0}%`;
    }

    // Rate Big Stat
    const rateEl = document.getElementById('cmp-improvement-rate');
    if (rateEl) {
        rateEl.textContent = (rate >= 0 ? '+' : '') + rate + '%';
        rateEl.className = 'big-stat ' + (rate >= 0 ? 'text-green' : 'text-danger');
    }

    // Added Skills
    const addedSkills = data.addedSkills || [];
    const addedSkillsContainer = document.getElementById('cmp-added-skills-container');
    if (addedSkillsContainer) {
        addedSkillsContainer.innerHTML = '';
        if (addedSkills.length > 0) {
            addedSkills.forEach(s => {
                const span = document.createElement('span');
                span.className = 'added-skill-tag';
                span.textContent = '+ ' + s;
                addedSkillsContainer.appendChild(span);
            });
        } else {
            addedSkillsContainer.innerHTML = '<span class="text-muted small">No new skills added in comparison version.</span>';
        }
    }

    // Skill Growth Big Stat
    const growthEl = document.getElementById('cmp-skill-growth');
    if (growthEl) {
        growthEl.textContent = `+${addedSkills.length} Skills`;
    }

    // Removed Skills
    const removedSkills = data.removedSkills || [];
    const removedSkillsContainer = document.getElementById('cmp-removed-skills-container');
    if (removedSkillsContainer) {
        removedSkillsContainer.innerHTML = '';
        if (removedSkills.length > 0) {
            removedSkills.forEach(s => {
                const span = document.createElement('span');
                span.className = 'removed-skill-tag';
                span.textContent = '- ' + s;
                removedSkillsContainer.appendChild(span);
            });
        } else {
            removedSkillsContainer.innerHTML = '<span class="text-muted small">No skills removed or omitted.</span>';
        }
    }

    // Added Keywords
    const addedKw = data.addedKeywords || [];
    const addedKwContainer = document.getElementById('cmp-added-keywords-container');
    if (addedKwContainer) {
        addedKwContainer.innerHTML = '';
        if (addedKw.length > 0) {
            addedKw.forEach(k => {
                const span = document.createElement('span');
                span.className = 'added-skill-tag';
                span.textContent = '+ ' + k;
                addedKwContainer.appendChild(span);
            });
        } else {
            addedKwContainer.innerHTML = '<span class="text-muted small">No new keywords detected.</span>';
        }
    }

    // Removed Keywords
    const removedKw = data.removedKeywords || [];
    const removedKwContainer = document.getElementById('cmp-removed-keywords-container');
    if (removedKwContainer) {
        removedKwContainer.innerHTML = '';
        if (removedKw.length > 0) {
            removedKw.forEach(k => {
                const span = document.createElement('span');
                span.className = 'removed-skill-tag';
                span.textContent = '- ' + k;
                removedKwContainer.appendChild(span);
            });
        } else {
            removedKwContainer.innerHTML = '<span class="text-muted small">No keywords removed.</span>';
        }
    }
}

// ----------------------------------------------------
// FEATURE 17: RESUME TEMPLATES FUNCTIONALITY
// ----------------------------------------------------
function initTemplates() {
    const tmplCards = document.querySelectorAll('.template-card');
    tmplCards.forEach(card => {
        card.addEventListener('click', () => {
            tmplCards.forEach(c => c.classList.remove('active'));
            card.classList.add('active');
            const tmplId = card.getAttribute('data-template');
            state.activeTemplate = tmplId;

            const badgeMap = {
                ats: 'ATS Friendly Resume',
                professional: 'Professional Corporate Resume',
                modern: 'Modern Polished Resume',
                minimal: 'Minimalist Clean Resume',
                creative: 'Creative Portfolio Resume'
            };
            const badgeEl = document.getElementById('tmpl-active-badge');
            if (badgeEl) badgeEl.textContent = badgeMap[tmplId] || 'Resume Template';

            renderTemplatePreview();
        });
    });

    const tmplSelect = document.getElementById('tmpl-source-select');
    if (tmplSelect) {
        tmplSelect.addEventListener('change', (e) => {
            state.selectedTmplSource = e.target.value;
            renderTemplatePreview();
        });
    }

    const btnPrint = document.getElementById('btn-tmpl-print');
    if (btnPrint) {
        btnPrint.addEventListener('click', () => {
            window.print();
        });
    }

    const btnExportHtml = document.getElementById('btn-tmpl-export-html');
    if (btnExportHtml) {
        btnExportHtml.addEventListener('click', () => {
            const canvas = document.getElementById('tmpl-preview-canvas');
            if (!canvas) return;
            const content = canvas.innerHTML;
            const fullDoc = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Resume Export</title></head><body>${content}</body></html>`;
            const blob = new Blob([fullDoc], { type: 'text/html' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Resume_${state.activeTemplate}.html`;
            a.click();
            URL.revokeObjectURL(url);
            showNotification('Resume HTML exported successfully!', 'success');
        });
    }

    const btnCopyText = document.getElementById('btn-tmpl-copy-text');
    if (btnCopyText) {
        btnCopyText.addEventListener('click', () => {
            const canvas = document.getElementById('tmpl-preview-canvas');
            if (!canvas) return;
            const text = canvas.innerText;
            navigator.clipboard.writeText(text).then(() => {
                showNotification('Resume text copied to clipboard!', 'success');
            }).catch(() => {
                showNotification('Failed to copy text.', 'danger');
            });
        });
    }
}

async function renderTemplatePreview() {
    const canvas = document.getElementById('tmpl-preview-canvas');
    if (!canvas) return;

    canvas.innerHTML = '<div class="text-center p-5 text-muted"><i class="fa-solid fa-spinner fa-spin fa-2x mb-3"></i><br>Rendering Resume Template...</div>';

    try {
        const payload = {
            templateId: state.activeTemplate,
            resumeId: (state.selectedTmplSource && state.selectedTmplSource !== 'profile') ? parseInt(state.selectedTmplSource) : null
        };

        const response = await fetch('/api/templates/render', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error('Failed to render template');
        const data = await response.json();

        if (data && data.html) {
            canvas.innerHTML = data.html;
        } else {
            canvas.innerHTML = '<div class="alert alert-danger">Error rendering template content.</div>';
        }
    } catch (err) {
        console.error(err);
        canvas.innerHTML = '<div class="text-center p-5 text-muted">Error loading template preview. Please ensure backend server is running.</div>';
    }
}

// ----------------------------------------------------
// FEATURE 18: LINKEDIN PROFILE ANALYZER FUNCTIONALITY
// ----------------------------------------------------
function initLinkedInAnalyzer() {
    const btnAutofill = document.getElementById('btn-linkedin-autofill');
    if (btnAutofill) {
        btnAutofill.addEventListener('click', () => autoFillLinkedInForm(true));
    }

    const btnRun = document.getElementById('btn-run-linkedin-analysis');
    if (btnRun) {
        btnRun.addEventListener('click', runLinkedInAnalysis);
    }
}

function autoFillLinkedInForm(notify = false) {
    const p = state.profile;
    if (!p) return;

    const roleInput = document.getElementById('li-target-role');
    const headlineInput = document.getElementById('li-headline');
    const aboutInput = document.getElementById('li-about');
    const skillsInput = document.getElementById('li-skills');
    const certsInput = document.getElementById('li-certs');
    const expInput = document.getElementById('li-experience');
    const urlInput = document.getElementById('li-profile-url');

    if (roleInput && !roleInput.value) roleInput.value = 'Senior Software Engineer';
    if (urlInput && p.linkedinUrl) urlInput.value = p.linkedinUrl;
    if (headlineInput && !headlineInput.value) {
        headlineInput.value = `${p.fullName || 'Software Candidate'} | Full Stack Engineer & Tech Specialist`;
    }
    if (aboutInput && !aboutInput.value) {
        aboutInput.value = `Passionate and results-driven engineering professional with hands-on experience building scalable applications, designing robust architecture, and delivering high-quality software solutions.`;
    }

    if (skillsInput && p.skills) {
        try {
            const parsed = JSON.parse(p.skills);
            if (Array.isArray(parsed)) skillsInput.value = parsed.join(', ');
            else skillsInput.value = p.skills;
        } catch (e) {
            skillsInput.value = p.skills;
        }
    }

    if (expInput && p.experience) {
        try {
            const parsed = JSON.parse(p.experience);
            if (Array.isArray(parsed) && parsed.length > 0) {
                expInput.value = parsed.map(x => `• ${x.title || x.role || 'Role'} at ${x.company || 'Company'}: ${x.description || x.details || ''}`).join('\n');
            }
        } catch (e) {}
    }

    if (notify) showNotification('LinkedIn form auto-filled from your profile details!', 'success');
}

async function runLinkedInAnalysis() {
    const btnRun = document.getElementById('btn-run-linkedin-analysis');
    const resultsContainer = document.getElementById('linkedin-results-container');
    if (!btnRun || !resultsContainer) return;

    const payload = {
        targetRole: document.getElementById('li-target-role').value.trim() || 'Software Engineer',
        profileUrl: document.getElementById('li-profile-url').value.trim(),
        headline: document.getElementById('li-headline').value.trim(),
        about: document.getElementById('li-about').value.trim(),
        skills: document.getElementById('li-skills').value.trim(),
        certifications: document.getElementById('li-certs').value.trim(),
        experience: document.getElementById('li-experience').value.trim()
    };

    if (!payload.headline && !payload.about && !payload.skills) {
        showNotification('Please enter at least a Headline, About summary, or Skills to analyze.', 'warning');
        return;
    }

    btnRun.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Auditing Profile...';
    btnRun.disabled = true;

    try {
        const response = await fetch('/api/analyzer/linkedin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) throw new Error('LinkedIn audit failed');
        const data = await response.json();

        renderLinkedInResults(data);
        resultsContainer.style.display = 'block';
        resultsContainer.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
        console.error(err);
        showNotification('Error performing LinkedIn analysis.', 'danger');
    } finally {
        btnRun.innerHTML = '<i class="fa-solid fa-chart-pie"></i> Run LinkedIn Profile Audit';
        btnRun.disabled = false;
    }
}

function renderLinkedInResults(data) {
    document.getElementById('li-overall-score').textContent = data.overallScore || 0;
    document.getElementById('li-score-grade').textContent = data.grade || 'LinkedIn Audit Complete';

    const catGrid = document.getElementById('li-categories-grid');
    if (catGrid && data.categoryScores) {
        catGrid.innerHTML = '';
        Object.keys(data.categoryScores).forEach(catName => {
            const item = data.categoryScores[catName];
            const card = document.createElement('div');
            card.className = 'category-score-card';
            card.innerHTML = `
                <div class="cat-header">
                    <span class="cat-title">${escapeHtml(catName)}</span>
                    <span class="cat-badge ${item.status}">${item.status}</span>
                </div>
                <div class="cat-bar-wrapper">
                    <div class="cat-bar-fill" style="width: ${item.score}%;"></div>
                </div>
                <div class="cat-footer">
                    <span>Score: ${item.score}/100</span>
                    <span>Weight: ${item.weight}</span>
                </div>
            `;
            catGrid.appendChild(card);
        });
    }

    const probsList = document.getElementById('li-problems-list');
    if (probsList) {
        probsList.innerHTML = '';
        const problems = data.identifiedProblems || [];
        if (problems.length > 0) {
            problems.forEach(p => {
                const div = document.createElement('div');
                div.className = 'issue-item';
                div.innerHTML = `<i class="fa-solid fa-circle-exclamation text-danger"></i> <span>${escapeHtml(p)}</span>`;
                probsList.appendChild(div);
            });
        } else {
            probsList.innerHTML = '<div class="alert alert-success"><i class="fa-solid fa-circle-check"></i> No critical profile issues detected! Excellent positioning.</div>';
        }
    }

    const suggsList = document.getElementById('li-suggestions-list');
    if (suggsList) {
        suggsList.innerHTML = '';
        const suggestions = data.actionableSuggestions || [];
        suggestions.forEach(s => {
            const div = document.createElement('div');
            div.className = 'suggestion-item';
            div.innerHTML = `<i class="fa-solid fa-lightbulb text-warning"></i> <span>${escapeHtml(s)}</span>`;
            suggsList.appendChild(div);
        });
    }
}

// ----------------------------------------------------
// FEATURE 19: GITHUB PROFILE ANALYZER FUNCTIONALITY
// ----------------------------------------------------
function initGitHubAnalyzer() {
    const btnRun = document.getElementById('btn-run-github-analysis');
    if (btnRun) {
        btnRun.addEventListener('click', runGitHubAnalysis);
    }
}

function autoFillGitHubForm(notify = false) {
    const p = state.profile;
    if (!p) return;

    const usernameInput = document.getElementById('gh-username');
    const roleInput = document.getElementById('gh-target-role');

    if (usernameInput && p.githubUrl && !usernameInput.value) {
        usernameInput.value = p.githubUrl;
    }
    if (roleInput && !roleInput.value) {
        roleInput.value = 'Full Stack Engineer';
    }
}

async function runGitHubAnalysis() {
    const btnRun = document.getElementById('btn-run-github-analysis');
    const resultsContainer = document.getElementById('github-results-container');
    if (!btnRun || !resultsContainer) return;

    const username = document.getElementById('gh-username').value.trim();
    const targetRole = document.getElementById('gh-target-role').value.trim() || 'Software Engineer';

    if (!username) {
        showNotification('Please enter a GitHub username or profile URL.', 'warning');
        return;
    }

    btnRun.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Auditing GitHub Profile...';
    btnRun.disabled = true;

    try {
        const response = await fetch('/api/analyzer/github', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, targetRole })
        });

        if (!response.ok) throw new Error('GitHub analysis failed');
        const data = await response.json();

        renderGitHubResults(data);
        resultsContainer.style.display = 'block';
        resultsContainer.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
        console.error(err);
        showNotification('Error performing GitHub analysis.', 'danger');
    } finally {
        btnRun.innerHTML = '<i class="fa-brands fa-github-alt"></i> Audit GitHub Developer Profile';
        btnRun.disabled = false;
    }
}

function renderGitHubResults(data) {
    document.getElementById('gh-overall-score').textContent = data.overallScore || 0;
    document.getElementById('gh-score-grade').textContent = data.grade || 'GitHub Developer Audit';

    const bannerCard = document.getElementById('gh-user-banner');
    if (bannerCard && data.retrievedStats) {
        const s = data.retrievedStats;
        const liveBadge = data.isLiveApiData 
            ? '<span class="badge badge-success"><i class="fa-solid fa-wifi"></i> Live GitHub API Data</span>' 
            : '<span class="badge badge-warning"><i class="fa-solid fa-database"></i> Benchmark Analysis</span>';

        const avatarSrc = s.avatarUrl || 'https://github.com/identicons/guest.png';
        const topLangsStr = (s.topLanguages && s.topLanguages.length > 0) ? s.topLanguages.join(', ') : 'Languages N/A';

        bannerCard.innerHTML = `
            <img src="${escapeHtml(avatarSrc)}" alt="Avatar" class="gh-avatar" onerror="this.src='https://github.githubassets.com/images/modules/logos_page/GitHub-Mark.png'">
            <div class="gh-user-info">
                <div class="flex-header">
                    <h3>${escapeHtml(s.name || data.username)} (@${escapeHtml(data.username)})</h3>
                    ${liveBadge}
                </div>
                <p>${escapeHtml(s.bio || 'Public GitHub Developer Profile')}</p>
                <div class="gh-stats-pills">
                    <span class="gh-pill"><i class="fa-solid fa-book-bookmark text-primary"></i> ${s.publicRepos || 0} Repositories</span>
                    <span class="gh-pill"><i class="fa-solid fa-star text-warning"></i> ${s.totalStars || 0} Stars</span>
                    <span class="gh-pill"><i class="fa-solid fa-code-fork text-cyan"></i> ${s.totalForks || 0} Forks</span>
                    <span class="gh-pill"><i class="fa-solid fa-users text-green"></i> ${s.followers || 0} Followers</span>
                    <span class="gh-pill"><i class="fa-solid fa-code text-purple"></i> ${escapeHtml(topLangsStr)}</span>
                </div>
            </div>
        `;
    }

    const catGrid = document.getElementById('gh-categories-grid');
    if (catGrid && data.categoryScores) {
        catGrid.innerHTML = '';
        Object.keys(data.categoryScores).forEach(catName => {
            const item = data.categoryScores[catName];
            const card = document.createElement('div');
            card.className = 'category-score-card';
            card.innerHTML = `
                <div class="cat-header">
                    <span class="cat-title">${escapeHtml(catName)}</span>
                    <span class="cat-badge ${item.status}">${item.status}</span>
                </div>
                <div class="cat-bar-wrapper">
                    <div class="cat-bar-fill" style="width: ${item.score}%;"></div>
                </div>
                <div class="cat-footer">
                    <span>Score: ${item.score}/100</span>
                    <span>Weight: ${item.weight}</span>
                </div>
            `;
            catGrid.appendChild(card);
        });
    }

    const probsList = document.getElementById('gh-problems-list');
    if (probsList) {
        probsList.innerHTML = '';
        const issues = data.identifiedIssues || [];
        if (issues.length > 0) {
            issues.forEach(issue => {
                const div = document.createElement('div');
                div.className = 'issue-item';
                div.innerHTML = `<i class="fa-solid fa-circle-exclamation text-danger"></i> <span>${escapeHtml(issue)}</span>`;
                probsList.appendChild(div);
            });
        } else {
            probsList.innerHTML = '<div class="alert alert-success"><i class="fa-solid fa-circle-check"></i> Great job! No critical repository issues found.</div>';
        }
    }

    const suggsList = document.getElementById('gh-suggestions-list');
    if (suggsList) {
        suggsList.innerHTML = '';
        const suggestions = data.actionableSuggestions || [];
        suggestions.forEach(s => {
            const div = document.createElement('div');
            div.className = 'suggestion-item';
            div.innerHTML = `<i class="fa-solid fa-rocket text-success"></i> <span>${escapeHtml(s)}</span>`;
            suggsList.appendChild(div);
        });
    }
}

// ----------------------------------------------------
// FEATURE: RECRUITER DASHBOARD FUNCTIONALITY
// ----------------------------------------------------
function initRecruiterDashboard() {
    const btnTrigger = document.getElementById('btn-rc-trigger-upload');
    const uploadCard = document.getElementById('rc-upload-card');
    const btnCloseUpload = document.getElementById('btn-rc-close-upload');

    if (btnTrigger && uploadCard) {
        btnTrigger.addEventListener('click', () => {
            uploadCard.style.display = uploadCard.style.display === 'none' ? 'block' : 'none';
            if (uploadCard.style.display === 'block') {
                uploadCard.scrollIntoView({ behavior: 'smooth' });
            }
        });
    }

    if (btnCloseUpload && uploadCard) {
        btnCloseUpload.addEventListener('click', () => {
            uploadCard.style.display = 'none';
        });
    }

    const dropzone = document.getElementById('rc-dropzone');
    const fileInput = document.getElementById('rc-file-input');

    if (dropzone && fileInput) {
        ['dragenter', 'dragover'].forEach(eventName => {
            dropzone.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropzone.style.borderColor = '#4f46e5';
                dropzone.style.backgroundColor = 'rgba(99, 102, 241, 0.12)';
            }, false);
        });

        ['dragleave', 'drop'].forEach(eventName => {
            dropzone.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropzone.style.borderColor = '#6366f1';
                dropzone.style.backgroundColor = '';
            }, false);
        });

        dropzone.addEventListener('drop', (e) => {
            const dt = e.dataTransfer;
            const files = dt.files;
            if (files && files.length > 0) {
                handleRecruiterBatchUpload(files);
            }
        });

        fileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files.length > 0) {
                handleRecruiterBatchUpload(e.target.files);
            }
        });
    }

    const skillInput = document.getElementById('rc-filter-skill');
    if (skillInput) {
        skillInput.addEventListener('input', (e) => {
            state.recruiter.filters.skill = e.target.value.trim().toLowerCase();
            renderRecruiterCandidates();
        });
    }

    const expMinInput = document.getElementById('rc-filter-exp-min');
    if (expMinInput) {
        expMinInput.addEventListener('input', (e) => {
            state.recruiter.filters.expMin = parseInt(e.target.value) || 0;
            renderRecruiterCandidates();
        });
    }

    const degreeSelect = document.getElementById('rc-filter-degree');
    if (degreeSelect) {
        degreeSelect.addEventListener('change', (e) => {
            state.recruiter.filters.degree = e.target.value;
            renderRecruiterCandidates();
        });
    }

    const atsSelect = document.getElementById('rc-filter-ats');
    if (atsSelect) {
        atsSelect.addEventListener('change', (e) => {
            state.recruiter.filters.atsRange = e.target.value;
            renderRecruiterCandidates();
        });
    }

    const btnToggleShortlisted = document.getElementById('btn-rc-toggle-shortlisted');
    if (btnToggleShortlisted) {
        btnToggleShortlisted.addEventListener('click', () => {
            state.recruiter.filters.shortlistedOnly = !state.recruiter.filters.shortlistedOnly;
            if (state.recruiter.filters.shortlistedOnly) {
                btnToggleShortlisted.classList.add('active');
                btnToggleShortlisted.style.background = '#e0e7ff';
                btnToggleShortlisted.style.borderColor = '#6366f1';
            } else {
                btnToggleShortlisted.classList.remove('active');
                btnToggleShortlisted.style.background = '';
                btnToggleShortlisted.style.borderColor = '';
            }
            renderRecruiterCandidates();
        });
    }

    const btnClearFilters = document.getElementById('btn-rc-clear-filters');
    const btnEmptyClear = document.getElementById('btn-rc-empty-clear');
    const resetFilters = () => {
        state.recruiter.filters = { skill: '', expMin: 0, degree: 'ALL', atsRange: 'ALL', shortlistedOnly: false };
        if (skillInput) skillInput.value = '';
        if (expMinInput) expMinInput.value = '';
        if (degreeSelect) degreeSelect.value = 'ALL';
        if (atsSelect) atsSelect.value = 'ALL';
        if (btnToggleShortlisted) {
            btnToggleShortlisted.classList.remove('active');
            btnToggleShortlisted.style.background = '';
            btnToggleShortlisted.style.borderColor = '';
        }
        renderRecruiterCandidates();
    };
    if (btnClearFilters) btnClearFilters.addEventListener('click', resetFilters);
    if (btnEmptyClear) btnEmptyClear.addEventListener('click', resetFilters);

    const sortSelect = document.getElementById('rc-sort-by');
    if (sortSelect) {
        sortSelect.addEventListener('change', (e) => {
            state.recruiter.sortBy = e.target.value;
            renderRecruiterCandidates();
        });
    }

    const btnTable = document.getElementById('btn-rc-view-table');
    const btnCards = document.getElementById('btn-rc-view-cards');
    if (btnTable && btnCards) {
        btnTable.addEventListener('click', () => {
            state.recruiter.viewMode = 'table';
            btnTable.classList.add('active');
            btnCards.classList.remove('active');
            renderRecruiterCandidates();
        });
        btnCards.addEventListener('click', () => {
            state.recruiter.viewMode = 'cards';
            btnCards.classList.add('active');
            btnTable.classList.remove('active');
            renderRecruiterCandidates();
        });
    }

    const selectAllCb = document.getElementById('rc-select-all');
    if (selectAllCb) {
        selectAllCb.addEventListener('change', (e) => {
            const isChecked = e.target.checked;
            const checkboxes = document.querySelectorAll('.rc-cand-checkbox');
            checkboxes.forEach(cb => {
                cb.checked = isChecked;
                const id = parseInt(cb.value);
                if (isChecked) state.recruiter.selectedIds.add(id);
                else state.recruiter.selectedIds.delete(id);
            });
            updateCompareSelectedButton();
        });
    }

    const btnCompareSelected = document.getElementById('btn-rc-compare-selected');
    if (btnCompareSelected) {
        btnCompareSelected.addEventListener('click', renderSideBySideComparison);
    }

    const modal = document.getElementById('recruiter-compare-modal');
    const btnCloseModal = document.getElementById('btn-close-rc-compare-modal');
    const btnCloseFooter = document.getElementById('btn-close-rc-compare-footer');

    const closeModal = () => {
        if (modal) modal.classList.remove('active');
    };
    if (btnCloseModal) btnCloseModal.addEventListener('click', closeModal);
    if (btnCloseFooter) btnCloseFooter.addEventListener('click', closeModal);
}

async function handleRecruiterBatchUpload(files) {
    const statusWrapper = document.getElementById('rc-upload-status-wrapper');
    const progressBar = document.getElementById('rc-batch-progress-bar');
    const progressText = document.getElementById('rc-batch-progress-text');
    const resultsList = document.getElementById('rc-file-results-list');
    const statusBadge = document.getElementById('rc-batch-status-badge');

    if (!statusWrapper || !resultsList) return;

    statusWrapper.style.display = 'block';
    resultsList.innerHTML = '';
    progressBar.style.width = '20%';
    progressText.textContent = `Processing Batch (0/${files.length})...`;
    statusBadge.textContent = 'Processing';
    statusBadge.className = 'badge badge-purple';

    const formData = new FormData();
    for (let i = 0; i < files.length; i++) {
        formData.append('files', files[i]);
    }

    try {
        progressBar.style.width = '60%';
        progressText.textContent = `Uploading & Analyzing ${files.length} Candidate Resumes...`;

        const response = await fetch('/api/recruiter/upload-batch', {
            method: 'POST',
            body: formData
        });

        if (!response.ok) throw new Error('Batch upload failed.');
        const data = await response.json();

        progressBar.style.width = '100%';
        progressText.textContent = `Batch Processing Complete (${files.length} Candidates Processed)!`;
        statusBadge.textContent = 'Completed';
        statusBadge.className = 'badge badge-success';

        const candidates = data.candidates || [];
        candidates.forEach(c => {
            const item = document.createElement('div');
            item.className = 'rc-file-status-item';
            if (c.status === 'SUCCESS') {
                item.innerHTML = `
                    <span><i class="fa-solid fa-circle-check text-success mr-2"></i> ${escapeHtml(c.fileName)} (${escapeHtml(c.candidateName)})</span>
                    <span class="badge badge-purple">ATS: ${c.atsScore}/100</span>
                `;
            } else {
                item.innerHTML = `
                    <span><i class="fa-solid fa-triangle-exclamation text-danger mr-2"></i> ${escapeHtml(c.fileName)}</span>
                    <span class="badge badge-danger">Failed</span>
                `;
            }
            resultsList.appendChild(item);
        });

        showNotification(`Successfully processed ${files.length} candidate resumes!`, 'success');
        loadRecruiterCandidates();
    } catch (err) {
        console.error(err);
        progressBar.style.width = '100%';
        progressBar.className = 'progress-bar bg-danger';
        progressText.textContent = 'Batch upload encountered an error.';
        statusBadge.textContent = 'Error';
        statusBadge.className = 'badge badge-danger';
        showNotification('Error processing batch resumes.', 'danger');
    }
}

async function loadRecruiterCandidates() {
    try {
        const response = await fetch('/api/recruiter/candidates');
        if (!response.ok) throw new Error('Failed to fetch candidates');
        const data = await response.json();

        state.recruiter.candidates = data.candidates || [];
        renderRecruiterCandidates();
    } catch (err) {
        console.error(err);
    }
}

function renderRecruiterCandidates() {
    let list = [...state.recruiter.candidates];
    const filters = state.recruiter.filters;

    if (filters.skill) {
        list = list.filter(c => {
            const skillsStr = (c.skills || []).join(' ').toLowerCase();
            return skillsStr.includes(filters.skill);
        });
    }

    if (filters.expMin > 0) {
        list = list.filter(c => (c.yearsOfExperience || 0) >= filters.expMin);
    }

    if (filters.degree !== 'ALL') {
        list = list.filter(c => c.degreeLevel === filters.degree);
    }

    if (filters.atsRange !== 'ALL') {
        if (filters.atsRange === '80-100') list = list.filter(c => c.atsScore >= 80);
        else if (filters.atsRange === '60-79') list = list.filter(c => c.atsScore >= 60 && c.atsScore <= 79);
        else if (filters.atsRange === '40-59') list = list.filter(c => c.atsScore >= 40 && c.atsScore <= 59);
        else if (filters.atsRange === '0-39') list = list.filter(c => c.atsScore < 40);
    }

    if (filters.shortlistedOnly) {
        list = list.filter(c => c.shortlisted === true);
    }

    const sortBy = state.recruiter.sortBy;
    if (sortBy === 'rank-asc') {
        list.sort((a, b) => (a.rank || 999) - (b.rank || 999));
    } else if (sortBy === 'rank-desc') {
        list.sort((a, b) => (b.rank || 0) - (a.rank || 0));
    } else if (sortBy === 'exp-desc') {
        list.sort((a, b) => (b.yearsOfExperience || 0) - (a.yearsOfExperience || 0));
    } else if (sortBy === 'name-asc') {
        list.sort((a, b) => (a.candidateName || '').localeCompare(b.candidateName || ''));
    }

    state.recruiter.filteredCandidates = list;

    const totalCount = state.recruiter.candidates.length;
    const shortlistedCount = state.recruiter.candidates.filter(c => c.shortlisted).length;
    let avgScore = 0;
    if (totalCount > 0) {
        const sum = state.recruiter.candidates.reduce((acc, c) => acc + (c.atsScore || 0), 0);
        avgScore = Math.round(sum / totalCount);
    }
    const topCandidate = state.recruiter.candidates.length > 0 ? state.recruiter.candidates[0].candidateName : 'None';

    const statTotal = document.getElementById('rc-stat-total');
    const statShort = document.getElementById('rc-stat-shortlisted');
    const statAvg = document.getElementById('rc-stat-avg-score');
    const statTop = document.getElementById('rc-stat-top-candidate');

    if (statTotal) statTotal.textContent = totalCount;
    if (statShort) statShort.textContent = shortlistedCount;
    if (statAvg) statAvg.textContent = `${avgScore} / 100`;
    if (statTop) statTop.textContent = topCandidate;

    const tableContainer = document.getElementById('rc-table-container');
    const cardsContainer = document.getElementById('rc-cards-container');
    const emptyContainer = document.getElementById('rc-empty-container');

    if (list.length === 0) {
        if (tableContainer) tableContainer.style.display = 'none';
        if (cardsContainer) cardsContainer.style.display = 'none';
        if (emptyContainer) emptyContainer.style.display = 'block';
        return;
    }

    if (emptyContainer) emptyContainer.style.display = 'none';

    if (state.recruiter.viewMode === 'table') {
        if (cardsContainer) cardsContainer.style.display = 'none';
        if (tableContainer) tableContainer.style.display = 'block';
        renderCandidateTable(list);
    } else {
        if (tableContainer) tableContainer.style.display = 'none';
        if (cardsContainer) cardsContainer.style.display = 'grid';
        renderCandidateCards(list);
    }
}

function renderCandidateTable(list) {
    const tbody = document.getElementById('rc-candidate-tbody');
    if (!tbody) return;

    tbody.innerHTML = '';
    list.forEach(c => {
        const tr = document.createElement('tr');
        const isSelected = state.recruiter.selectedIds.has(c.id);
        const rankClass = c.rank <= 3 ? `rank-${c.rank}` : '';
        const starClass = c.shortlisted ? 'active' : '';
        const skillsPills = (c.skills || []).slice(0, 4).map(s => `<span class="cand-skill-pill">${escapeHtml(s)}</span>`).join('');

        tr.innerHTML = `
            <td><input type="checkbox" class="rc-cand-checkbox" value="${c.id}" ${isSelected ? 'checked' : ''}></td>
            <td><span class="rank-badge ${rankClass}">#${c.rank}</span></td>
            <td>
                <strong>${escapeHtml(c.candidateName)}</strong><br>
                <small class="text-muted">${escapeHtml(c.fileName)}</small>
            </td>
            <td>
                <span class="badge badge-purple" style="font-size: 0.9rem;">${c.atsScore} / 100</span><br>
                <small class="text-muted">${c.atsCompatibility}</small>
            </td>
            <td><div class="cand-skill-pills">${skillsPills || '<span class="text-muted small">N/A</span>'}</div></td>
            <td><strong>~${c.yearsOfExperience} yrs</strong></td>
            <td><span class="badge badge-outline">${escapeHtml(c.degreeLevel)}</span></td>
            <td class="text-center">
                <button class="star-btn ${starClass}" onclick="toggleCandidateShortlist(${c.id})" title="Toggle Shortlist">
                    <i class="fa-${c.shortlisted ? 'solid' : 'regular'} fa-star"></i>
                </button>
            </td>
            <td>
                <button class="btn btn-sm btn-outline mr-1" onclick="viewResumeDetails(${c.id})" title="View Details"><i class="fa-solid fa-eye"></i></button>
                <button class="btn btn-sm btn-secondary" onclick="downloadCandidateReport(${c.id})" title="Download Report"><i class="fa-solid fa-download"></i></button>
            </td>
        `;
        tbody.appendChild(tr);
    });

    const checkboxes = tbody.querySelectorAll('.rc-cand-checkbox');
    checkboxes.forEach(cb => {
        cb.addEventListener('change', (e) => {
            const id = parseInt(e.target.value);
            if (e.target.checked) state.recruiter.selectedIds.add(id);
            else state.recruiter.selectedIds.delete(id);
            updateCompareSelectedButton();
        });
    });
}

function renderCandidateCards(list) {
    const grid = document.getElementById('rc-cards-container');
    if (!grid) return;

    grid.innerHTML = '';
    list.forEach(c => {
        const card = document.createElement('div');
        card.className = 'candidate-card';
        const isSelected = state.recruiter.selectedIds.has(c.id);
        const rankClass = c.rank <= 3 ? `rank-${c.rank}` : '';
        const starClass = c.shortlisted ? 'active' : '';
        const skillsPills = (c.skills || []).slice(0, 5).map(s => `<span class="cand-skill-pill">${escapeHtml(s)}</span>`).join('');

        card.innerHTML = `
            <div class="cand-card-header">
                <span class="rank-badge ${rankClass}">#${c.rank}</span>
                <div>
                    <input type="checkbox" class="rc-cand-checkbox mr-2" value="${c.id}" ${isSelected ? 'checked' : ''}>
                    <button class="star-btn ${starClass}" onclick="toggleCandidateShortlist(${c.id})" title="Toggle Shortlist">
                        <i class="fa-${c.shortlisted ? 'solid' : 'regular'} fa-star"></i>
                    </button>
                </div>
            </div>
            <div class="cand-card-title">
                <h4>${escapeHtml(c.candidateName)}</h4>
                <p>${escapeHtml(c.fileName)}</p>
            </div>
            <div class="cand-card-meta">
                <span><i class="fa-solid fa-gauge-high text-warning"></i> ATS: <strong>${c.atsScore}/100</strong></span>
                <span><i class="fa-solid fa-briefcase text-green"></i> <strong>~${c.yearsOfExperience} yrs</strong></span>
                <span><i class="fa-solid fa-graduation-cap text-cyan"></i> <strong>${escapeHtml(c.degreeLevel)}</strong></span>
            </div>
            <div class="cand-skill-pills">${skillsPills || '<span class="text-muted small">No skills detected</span>'}</div>
            <div class="flex-header mt-2">
                <button class="btn btn-sm btn-outline" onclick="viewResumeDetails(${c.id})"><i class="fa-solid fa-eye"></i> Details</button>
                <button class="btn btn-sm btn-secondary" onclick="downloadCandidateReport(${c.id})"><i class="fa-solid fa-download"></i> Report</button>
            </div>
        `;
        grid.appendChild(card);
    });

    const checkboxes = grid.querySelectorAll('.rc-cand-checkbox');
    checkboxes.forEach(cb => {
        cb.addEventListener('change', (e) => {
            const id = parseInt(e.target.value);
            if (e.target.checked) state.recruiter.selectedIds.add(id);
            else state.recruiter.selectedIds.delete(id);
            updateCompareSelectedButton();
        });
    });
}

function updateCompareSelectedButton() {
    const btnCompare = document.getElementById('btn-rc-compare-selected');
    const countSpan = document.getElementById('rc-selected-count');
    const size = state.recruiter.selectedIds.size;

    if (countSpan) countSpan.textContent = size;
    if (btnCompare) {
        if (size >= 2) {
            btnCompare.disabled = false;
            btnCompare.className = 'btn btn-primary';
        } else {
            btnCompare.disabled = true;
            btnCompare.className = 'btn btn-secondary';
        }
    }
}

async function toggleCandidateShortlist(candidateId) {
    try {
        const response = await fetch(`/api/recruiter/candidates/${candidateId}/shortlist`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        });
        if (!response.ok) throw new Error('Failed to toggle shortlist status');
        const updated = await response.json();

        const idx = state.recruiter.candidates.findIndex(c => c.id === candidateId);
        if (idx !== -1) {
            state.recruiter.candidates[idx].shortlisted = updated.shortlisted;
        }

        showNotification(updated.shortlisted ? 'Candidate shortlisted!' : 'Candidate removed from shortlist.', 'info');
        renderRecruiterCandidates();
    } catch (err) {
        console.error(err);
        showNotification('Error toggling candidate shortlist.', 'danger');
    }
}

function downloadCandidateReport(candidateId) {
    fetch(`/api/recruiter/candidates/${candidateId}/report`).then(async response => {
        if (!response.ok) throw new Error('Unable to download this candidate report.');
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Candidate_Report_${candidateId}.txt`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    }).catch(error => showNotification(error.message, 'danger'));
}

function renderSideBySideComparison() {
    const selectedIds = Array.from(state.recruiter.selectedIds);
    if (selectedIds.length < 2) {
        showNotification('Please select at least 2 candidates to compare side-by-side.', 'warning');
        return;
    }

    const modal = document.getElementById('recruiter-compare-modal');
    const canvas = document.getElementById('rc-compare-canvas');
    if (!modal || !canvas) return;

    const selectedCandidates = state.recruiter.candidates.filter(c => selectedIds.includes(c.id));

    canvas.innerHTML = '';
    selectedCandidates.forEach(c => {
        const card = document.createElement('div');
        card.className = 'rc-compare-card';

        const skillsTags = (c.skills || []).map(s => `<span class="badge badge-purple mr-1 mb-1">${escapeHtml(s)}</span>`).join('');
        const strengthsList = (c.strengths || []).map(st => `<li><i class="fa-solid fa-check text-success mr-1"></i> ${escapeHtml(st)}</li>`).join('');
        const weaknessesList = (c.weaknesses || []).map(wk => `<li><i class="fa-solid fa-xmark text-danger mr-1"></i> ${escapeHtml(wk)}</li>`).join('');

        card.innerHTML = `
            <div class="flex-header">
                <div>
                    <span class="rank-badge rank-${c.rank <= 3 ? c.rank : ''}">#${c.rank}</span>
                    <h4 class="d-inline-block ml-2 mb-0">${escapeHtml(c.candidateName)}</h4>
                </div>
                <span class="badge badge-${c.shortlisted ? 'warning' : 'outline'}">${c.shortlisted ? '★ Shortlisted' : 'Standard'}</span>
            </div>
            <p class="text-muted small">${escapeHtml(c.fileName)}</p>

            <div class="overall-score-banner p-3">
                <div class="score-dial" style="width:70px; height:70px;">
                    <span class="score-number" style="font-size:1.5rem;">${c.atsScore}</span>
                </div>
                <div class="score-banner-text">
                    <h4 class="mb-0" style="color:#fff;">${c.atsCompatibility}</h4>
                    <p style="font-size:0.8rem;">ATS Compatibility</p>
                </div>
            </div>

            <div>
                <strong>Experience & Education:</strong>
                <p class="mb-1"><i class="fa-solid fa-briefcase text-green"></i> ~${c.yearsOfExperience} Years Experience</p>
                <p class="mb-0"><i class="fa-solid fa-graduation-cap text-cyan"></i> Degree: ${escapeHtml(c.degreeLevel)}</p>
            </div>

            <div>
                <strong>Extracted Skills:</strong>
                <div class="mt-1">${skillsTags || '<span class="text-muted small">None</span>'}</div>
            </div>

            <div>
                <strong>Key Strengths:</strong>
                <ul class="list-unstyled small mt-1 mb-0">${strengthsList}</ul>
            </div>

            <div>
                <strong>Gaps / Weaknesses:</strong>
                <ul class="list-unstyled small mt-1 mb-0">${weaknessesList}</ul>
            </div>

            <div class="mt-2">
                <button class="btn btn-sm btn-outline btn-block" onclick="downloadCandidateReport(${c.id})"><i class="fa-solid fa-download"></i> Download Full Report</button>
            </div>
        `;
        canvas.appendChild(card);
    });

    modal.classList.add('active');
}
