const admin = require('../config/firebase');
const db = require('../config/db');

/**
 * GET /api/data-storage
 * Aggregates files from various collections based on branch, category, and date range.
 */
exports.getFiles = async (req, res) => {
    try {
        const { branch, category, startDate, endDate } = req.query;
        let { page = 1, limit = 20 } = req.query;

        page = parseInt(page);
        limit = parseInt(limit);

        const user = req.user;
        const userRole = (user.role || '').toLowerCase();
        const isAdmin = userRole === 'admin' || userRole === 'sub-admin' || userRole === 'super-admin';

        // Role-based branch lock
        let targetBranch = branch;
        if (!isAdmin) {
            targetBranch = user.branchName || user.branch;
        }

        // Normalize date filter boundaries
        let parsedStartDate = null;
        let parsedEndDate = null;
        if (startDate) {
            parsedStartDate = new Date(startDate);
            parsedStartDate.setHours(0, 0, 0, 0);
        }
        if (endDate) {
            parsedEndDate = new Date(endDate);
            parsedEndDate.setHours(23, 59, 59, 999);
        }

        const collections = {
            Staff: { name: 'users', fileFields: ['imageUrl'], category: 'Staff' },
            Branch: { name: 'branches', fileFields: ['imageUrl'], category: 'Branch' },
            Tickets: { name: 'tickets', fileFields: ['imageUrl', 'documentUrl'], category: 'Tickets' },
            License: { name: 'licenses', fileFields: ['imageUrl', 'documentUrl'], category: 'License' },
            Delivery: { name: 'deliveries', fileFields: ['image_url', 'pdf_url'], category: 'Delivery' },
            Form: { name: 'form_submissions', fileFields: ['data'], category: 'Form' }
        };

        const activeCategories = category && category !== 'All' ? [category] : Object.keys(collections);
        let allFiles = [];

        // Helper to check if a string is a Firebase Storage URL
        const isStorageUrl = (url) => {
            return typeof url === 'string' && url.startsWith('http') && url.includes('firebasestorage');
        };

        // Helper to extract filename from storage URL
        const getFileName = (url) => {
            try {
                const decodedUrl = decodeURIComponent(url);
                const parts = decodedUrl.split('/');
                const lastPart = parts[parts.length - 1].split('?')[0];
                // Remove UUID prefix if present (e.g., folder/uuid_filename.ext)
                return lastPart.includes('_') ? lastPart.split('_').slice(1).join('_') : lastPart;
            } catch (e) {
                return 'File';
            }
        };

        for (const catKey of activeCategories) {
            const config = collections[catKey];
            let query = db.collection(config.name);

            const snapshot = await query.get();
            
            snapshot.forEach(doc => {
                const data = doc.data();
                
                // Branch Filtering
                const docBranch = data.branchName || data.branch || data.name; 
                if (targetBranch && targetBranch !== 'All' && docBranch !== targetBranch) {
                    return;
                }

                const uploadedBy = data.submittedByName || data.createdByName || data.manager || (data.firstName ? `${data.firstName} ${data.lastName}` : null) || 'System';

                // Generate a descriptive display name based on context
                const getDisplayName = (originalFileName) => {
                    let name = originalFileName;
                    if (catKey === 'Staff') name = `Staff - ${data.firstName || ''} ${data.lastName || ''}`.trim();
                    else if (catKey === 'Branch') name = `Branch - ${data.name || data.branchName || 'Image'}`;
                    else if (catKey === 'Tickets') name = `Ticket - ${data.subject || data.title || 'Attachment'}`;
                    else if (catKey === 'License') name = `License - ${data.title || data.type || 'Document'}`;
                    else if (catKey === 'Delivery') name = `Delivery - ${data.supplierName || data.supplier || 'Receipt'}`;
                    else if (catKey === 'Form') name = `Form - ${data.formName || 'Submission'}`;
                    
                    // If it's still generic or we want to ensure it's clean
                    if (!name || name.toLowerCase().includes('upload.jp')) {
                        name = `${config.category} File`;
                    }
                    return name;
                };

                // Helper to get specific upload timestamp for a field
                const getFieldUploadDate = (field) => {
                    let ts = null;
                    if (field === 'imageUrl' || field === 'image_url') {
                        ts = data.imageUpdatedAt || data.createdAt || data.order_date || data.submittedAt;
                    } else if (field === 'documentUrl') {
                        ts = data.documentUpdatedAt || data.createdAt || data.order_date || data.submittedAt;
                    } else if (field === 'pdf_url') {
                        ts = data.pdfUpdatedAt || data.createdAt || data.order_date || data.submittedAt;
                    } else {
                        ts = data.createdAt || data.order_date || data.submittedAt || data.updatedAt;
                    }
                    
                    if (!ts) return null;
                    if (ts.toDate) return ts.toDate();
                    return new Date(ts);
                };

                // Extract files
                if (catKey === 'Form') {
                    if (data.data && typeof data.data === 'object') {
                        Object.values(data.data).forEach(val => {
                            if (isStorageUrl(val)) {
                                const originalName = getFileName(val);
                                const fileUploadDate = getFieldUploadDate('data');
                                
                                // Apply Date Filtering per file
                                if (parsedStartDate && fileUploadDate && fileUploadDate < parsedStartDate) return;
                                if (parsedEndDate && fileUploadDate && fileUploadDate > parsedEndDate) return;

                                allFiles.push({
                                    id: `${doc.id}_${Math.random().toString(36).substr(2, 9)}`,
                                    url: val,
                                    fileName: getDisplayName(originalName),
                                    fileType: val.toLowerCase().includes('.pdf') ? 'document' : 'image',
                                    category: 'Form',
                                    branch: docBranch || 'General',
                                    uploadedBy,
                                    uploadedAt: fileUploadDate ? fileUploadDate.toISOString() : null,
                                    sourceId: doc.id,
                                    sourceCollection: config.name,
                                    metadata: { 
                                        formName: data.formName,
                                        originalFileName: originalName
                                    }
                                });
                            }
                        });
                    }
                } else {
                    config.fileFields.forEach(field => {
                        const url = data[field];
                        if (isStorageUrl(url)) {
                            const originalName = getFileName(url);
                            const fileUploadDate = getFieldUploadDate(field);

                            // Apply Date Filtering per file
                            if (parsedStartDate && fileUploadDate && fileUploadDate < parsedStartDate) return;
                            if (parsedEndDate && fileUploadDate && fileUploadDate > parsedEndDate) return;

                            allFiles.push({
                                id: `${doc.id}_${field}`,
                                url: url,
                                fileName: getDisplayName(originalName),
                                fileType: (url.toLowerCase().includes('.pdf') || field.toLowerCase().includes('document')) ? 'document' : 'image',
                                category: config.category,
                                branch: docBranch || 'General',
                                uploadedBy,
                                uploadedAt: fileUploadDate ? fileUploadDate.toISOString() : null,
                                sourceId: doc.id,
                                sourceCollection: config.name,
                                metadata: { 
                                    title: data.title || data.subject || data.name || config.category,
                                    originalFileName: originalName
                                }
                            });
                        }
                    });
                }
            });
        }

        // Sort by date descending
        allFiles.sort((a, b) => {
            const dateA = a.uploadedAt ? new Date(a.uploadedAt).getTime() : 0;
            const dateB = b.uploadedAt ? new Date(b.uploadedAt).getTime() : 0;
            return dateB - dateA;
        });

        // Pagination
        const total = allFiles.length;
        const startIndex = (page - 1) * limit;
        const paginatedFiles = allFiles.slice(startIndex, startIndex + limit);

        res.json({
            files: paginatedFiles,
            total,
            page,
            limit,
            hasMore: startIndex + paginatedFiles.length < total
        });

    } catch (error) {
        console.error('Error fetching data storage files:', error);
        res.status(500).json({ message: 'Failed to fetch storage data: ' + error.message });
    }
};
